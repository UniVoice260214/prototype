import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { Professor } from './entities/professor.entity';
import { User } from '../user/entities/user.entity';
import { Department } from '../department/entities/department.entity';
import {
  BCRYPT_ROUNDS,
  isUniqueViolation,
  normalizeEmail,
} from '../../common/util/credentials';
import {
  CreateProfessorAccountDto,
  CreateProfessorDto,
  UpdateProfessorDto,
} from './dto/professor.dto';

@Injectable()
export class ProfessorService {
  constructor(
    @InjectRepository(Professor) private readonly repo: Repository<Professor>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async create(dto: CreateProfessorDto): Promise<Professor> {
    const user = await this.users.findOne({ where: { id: dto.userId } });
    if (!user) throw new NotFoundException(`User ${dto.userId} not found`);
    if (user.role !== 'professor') {
      throw new BadRequestException('User role must be professor');
    }
    const exists = await this.repo.findOne({ where: { userId: dto.userId } });
    if (exists) {
      throw new ConflictException(
        'Professor profile already exists for this user',
      );
    }
    return this.repo.save(this.repo.create(dto));
  }

  /**
   * 교수자 계정 발급 (관리자 전용). User(role=professor) + Professor 프로필을
   * 한 트랜잭션으로 만들어, 프로필 없는 교수 계정이 남지 않게 한다.
   */
  async createWithAccount(dto: CreateProfessorAccountDto): Promise<Professor> {
    const email = normalizeEmail(dto.email);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const professorId = await this.createAccountRows(dto, email, passwordHash);
    return this.findOne(professorId);
  }

  private async createAccountRows(
    dto: CreateProfessorAccountDto,
    email: string,
    passwordHash: string,
  ): Promise<string> {
    try {
      return await this.repo.manager.transaction(async (manager) => {
        const department = await manager.findOne(Department, {
          where: { id: dto.departmentId },
        });
        if (!department) {
          throw new NotFoundException(
            `Department ${dto.departmentId} not found`,
          );
        }
        const duplicate = await manager
          .createQueryBuilder(User, 'user')
          .where('LOWER(user.email) = :email', { email })
          .getOne();
        if (duplicate) throw new ConflictException('Email already registered');

        const user = await manager.save(
          manager.create(User, {
            email,
            passwordHash,
            name: dto.name,
            role: 'professor',
          }),
        );
        const professor = await manager.save(
          manager.create(Professor, {
            userId: user.id,
            departmentId: department.id,
          }),
        );
        return professor.id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
  }

  /** 최근 등록순. 관리자 화면 목록에 소속(학과·학교)을 함께 보여 준다. */
  findAll(departmentId?: string) {
    return this.repo.find({
      where: departmentId ? { departmentId } : {},
      relations: { user: true, department: { school: true } },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<Professor> {
    const p = await this.repo.findOne({
      where: { id },
      relations: { user: true, department: { school: true } },
    });
    if (!p) throw new NotFoundException(`Professor ${id} not found`);
    return p;
  }

  async update(id: string, dto: UpdateProfessorDto): Promise<Professor> {
    const p = await this.findOne(id);
    Object.assign(p, dto);
    return this.repo.save(p);
  }

  async remove(id: string): Promise<void> {
    const res = await this.repo.delete(id);
    if (!res.affected) throw new NotFoundException(`Professor ${id} not found`);
  }
}
