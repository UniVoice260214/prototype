import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  BCRYPT_ROUNDS,
  isUniqueViolation,
  normalizeEmail,
} from '../../common/util/credentials';
import { assertRecentLogin } from '../../common/util/recent-login';
import { Student } from '../student/entities/student.entity';
import { User } from '../user/entities/user.entity';
import { ChangePasswordDto, MeResponseDto } from './dto/account.dto';
import { LoginDto, TokenResponseDto } from './dto/login.dto';
import { SignupStudentDto } from './dto/signup-student.dto';
import { SocialAccount } from './entities/social-account.entity';

/**
 * 계정이 없을 때도 bcrypt 비교 한 번만큼 시간을 쓰게 해 응답 시간으로
 * 가입 여부를 추측하기 어렵게 한다. (임의 문자열의 bcrypt 해시, cost 10 — 어떤 입력과도 맞지 않음)
 */
const DUMMY_HASH =
  '$2b$10$mrY.cmpV0gXB6mJOZ9asgO/s25ve1g5Imi9vh.zXfRhWv9ecFJJHK';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Student) private readonly students: Repository<Student>,
    @InjectRepository(SocialAccount)
    private readonly socialAccounts: Repository<SocialAccount>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async loginUser(dto: LoginDto): Promise<TokenResponseDto> {
    const user = await this.findUserByEmail(dto.email);
    await this.assertPassword(dto.password, user?.passwordHash);
    return this.issueUserToken(user!);
  }

  async signupStudent(dto: SignupStudentDto): Promise<TokenResponseDto> {
    const email = normalizeEmail(dto.email);
    if (await this.findStudentByEmail(email)) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    let student: Student;
    try {
      student = await this.students.save(
        this.students.create({
          email,
          passwordHash,
          name: dto.name.trim(),
          preferredLocale: dto.preferredLocale ?? null,
        }),
      );
    } catch (err) {
      // 위 중복 검사와 저장 사이에 같은 이메일 가입이 끼어든 경우.
      if (isUniqueViolation(err)) {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
    return this.issueStudentToken(student.id);
  }

  async loginStudent(dto: LoginDto): Promise<TokenResponseDto> {
    const student = await this.findStudentByEmail(dto.email);
    await this.assertPassword(dto.password, student?.passwordHash);
    return this.issueStudentToken(student!.id);
  }

  /** 로그인한 계정의 프로필 + 로그인 수단(비밀번호 여부, 연동된 소셜 계정). */
  async getMe(auth: AuthUser): Promise<MeResponseDto> {
    const owner = await this.loadOwner(auth);
    const linked = await this.socialAccounts.find({
      where: owner.isStudent
        ? { studentId: owner.entity.id }
        : { userId: owner.entity.id },
      order: { createdAt: 'ASC' },
    });
    const base = {
      id: owner.entity.id,
      email: owner.entity.email,
      name: owner.entity.name,
      hasPassword: Boolean(owner.entity.passwordHash),
      linkedAccounts: linked.map((row) => ({
        provider: row.provider,
        email: row.email,
        linkedAt: row.createdAt,
      })),
    };
    if (owner.isStudent) {
      return {
        ...base,
        type: 'student',
        role: 'student',
        preferredLocale: owner.entity.preferredLocale,
      };
    }
    return { ...base, type: 'user', role: owner.entity.role };
  }

  /**
   * 비밀번호 변경. 소셜 전용 계정(비밀번호 없음)은 기존 비밀번호 없이 처음 설정할 수 있다.
   */
  async changePassword(auth: AuthUser, dto: ChangePasswordDto): Promise<void> {
    const owner = await this.loadOwner(auth);
    const current = owner.entity.passwordHash;
    if (current) {
      if (!dto.currentPassword) {
        throw new BadRequestException('currentPassword is required');
      }
      const ok = await bcrypt.compare(dto.currentPassword, current);
      if (!ok) throw new UnauthorizedException('Current password is incorrect');
    } else {
      // 기존 비밀번호가 없으면 확인할 것이 없으니, 방금 로그인한 토큰으로만 처음 설정할 수 있다.
      assertRecentLogin(auth);
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    if (owner.isStudent) {
      await this.students.update(owner.entity.id, { passwordHash });
    } else {
      await this.users.update(owner.entity.id, { passwordHash });
    }
  }

  findUserByEmail(email: string): Promise<User | null> {
    return this.users
      .createQueryBuilder('user')
      .where('LOWER(user.email) = :email', { email: normalizeEmail(email) })
      .getOne();
  }

  findStudentByEmail(email: string): Promise<Student | null> {
    return this.students
      .createQueryBuilder('student')
      .where('LOWER(student.email) = :email', { email: normalizeEmail(email) })
      .getOne();
  }

  async issueUserToken(user: User): Promise<TokenResponseDto> {
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, type: 'user' },
      this.signOpts('JWT_EXPIRES_IN', '1d'),
    );
    return { accessToken, tokenType: 'Bearer', role: user.role };
  }

  async issueStudentToken(studentId: string): Promise<TokenResponseDto> {
    const accessToken = await this.jwt.signAsync(
      { sub: studentId, role: 'student', type: 'student' },
      this.signOpts('JWT_EXPIRES_IN', '1d'),
    );
    return { accessToken, tokenType: 'Bearer', role: 'student' };
  }

  async signJoinToken(
    sessionId: string,
    studentId: string | 'guest' = 'guest',
  ): Promise<string> {
    return this.jwt.signAsync(
      { sub: studentId, sessionId, type: 'session-join' },
      this.signOpts('JWT_JOIN_TOKEN_EXPIRES_IN', '24h'),
    );
  }

  async verifyJoinToken(
    token: string,
  ): Promise<{ sub: string; sessionId: string }> {
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        sessionId: string;
        type: string;
      }>(token);
      if (payload.type !== 'session-join') {
        throw new UnauthorizedException('Not a join token');
      }
      return { sub: payload.sub, sessionId: payload.sessionId };
    } catch {
      throw new UnauthorizedException('Invalid or expired join token');
    }
  }

  private async assertPassword(
    password: string,
    hash: string | null | undefined,
  ): Promise<void> {
    // 계정이 없거나 소셜 전용(비밀번호 없음)이어도 같은 메시지, 비슷한 응답 시간.
    const ok = await bcrypt.compare(password, hash || DUMMY_HASH);
    if (!hash || !ok) throw new UnauthorizedException('Invalid credentials');
  }

  private async loadOwner(
    auth: AuthUser,
  ): Promise<
    { isStudent: true; entity: Student } | { isStudent: false; entity: User }
  > {
    if (auth.type === 'student') {
      const entity = await this.students.findOne({ where: { id: auth.sub } });
      if (!entity) throw new NotFoundException('Account not found');
      return { isStudent: true, entity };
    }
    if (auth.type === 'user') {
      const entity = await this.users.findOne({ where: { id: auth.sub } });
      if (!entity) throw new NotFoundException('Account not found');
      return { isStudent: false, entity };
    }
    throw new UnauthorizedException('Login token required');
  }

  private signOpts(envKey: string, fallback: string): JwtSignOptions {
    return {
      expiresIn: this.config.get<string>(
        envKey,
        fallback,
      ) as JwtSignOptions['expiresIn'],
    };
  }
}
