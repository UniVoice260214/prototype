import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../auth.service';

function queryBuilderReturning(result: unknown) {
  const qb = {
    where: jest.fn(() => qb),
    getOne: jest.fn(async () => result),
  };
  return qb;
}

function makeService(options: {
  userByEmail?: any;
  studentByEmail?: any;
  studentById?: any;
  userById?: any;
  linked?: any[];
}) {
  const users = {
    createQueryBuilder: jest.fn(() =>
      queryBuilderReturning(options.userByEmail ?? null),
    ),
    findOne: jest.fn(async () => options.userById ?? null),
    update: jest.fn(),
  };
  const students = {
    createQueryBuilder: jest.fn(() =>
      queryBuilderReturning(options.studentByEmail ?? null),
    ),
    findOne: jest.fn(async () => options.studentById ?? null),
    save: jest.fn(async (entity) => ({ id: 'student-new', ...entity })),
    create: jest.fn((entity) => entity),
    update: jest.fn(),
  };
  const socialAccounts = { find: jest.fn(async () => options.linked ?? []) };
  const jwt = { signAsync: jest.fn(async () => 'signed-token') };
  const config = {
    get: jest.fn((_key: string, fallback?: string) => fallback),
  };
  const service = new AuthService(
    users as any,
    students as any,
    socialAccounts as any,
    jwt as any,
    config as any,
  );
  return { service, users, students, socialAccounts, jwt };
}

describe('AuthService', () => {
  it('stores student signups with a lowercased email and trimmed name', async () => {
    const { service, students, jwt } = makeService({});

    const result = await service.signupStudent({
      email: '  Nguyen@Univ.AC.kr ',
      password: 'Passw0rd!',
      name: '  Nguyen Van A ',
      preferredLocale: 'vi-VN',
    });

    expect(students.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'nguyen@univ.ac.kr',
        name: 'Nguyen Van A',
        preferredLocale: 'vi-VN',
      }),
    );
    const saved = students.create.mock.calls[0][0];
    expect(await bcrypt.compare('Passw0rd!', saved.passwordHash)).toBe(true);
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'student-new', role: 'student', type: 'student' },
      expect.anything(),
    );
    expect(result).toEqual({
      accessToken: 'signed-token',
      tokenType: 'Bearer',
      role: 'student',
    });
  });

  it('maps a concurrent duplicate signup (unique violation) to 409', async () => {
    const { service, students } = makeService({});
    students.save.mockRejectedValueOnce(
      Object.assign(new Error('duplicate key'), {
        driverError: { code: '23505' },
      }),
    );
    await expect(
      service.signupStudent({
        email: 'race@univ.ac.kr',
        password: 'Passw0rd!',
        name: 'A',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a signup whose email already exists in any letter case', async () => {
    const { service, students } = makeService({
      studentByEmail: { id: 'student-1', email: 'Nguyen@univ.ac.kr' },
    });

    await expect(
      service.signupStudent({
        email: 'nguyen@univ.ac.kr',
        password: 'Passw0rd!',
        name: 'A',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(students.save).not.toHaveBeenCalled();
  });

  it('refuses email login for a social-only student (no password)', async () => {
    const { service } = makeService({
      studentByEmail: { id: 'student-1', passwordHash: null },
    });

    await expect(
      service.loginStudent({ email: 'a@b.com', password: 'anything-123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('gives the same error for an unknown email and a wrong password', async () => {
    const unknown = makeService({});
    const wrong = makeService({
      userByEmail: {
        id: 'user-1',
        role: 'professor',
        passwordHash: await bcrypt.hash('right-password', 4),
      },
    });

    await expect(
      unknown.service.loginUser({ email: 'x@y.com', password: 'whatever-1' }),
    ).rejects.toThrow('Invalid credentials');
    await expect(
      wrong.service.loginUser({ email: 'x@y.com', password: 'wrong-pass-1' }),
    ).rejects.toThrow('Invalid credentials');
  });

  it('logs a professor in and puts the role into the token', async () => {
    const { service, jwt } = makeService({
      userByEmail: {
        id: 'user-1',
        role: 'professor',
        passwordHash: await bcrypt.hash('right-password', 4),
      },
    });

    const result = await service.loginUser({
      email: 'PROF@univ.ac.kr',
      password: 'right-password',
    });

    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'user-1', role: 'professor', type: 'user' },
      expect.anything(),
    );
    expect(result.role).toBe('professor');
  });

  describe('changePassword', () => {
    it('lets a social-only account set a first password without the old one', async () => {
      const { service, students } = makeService({
        studentById: { id: 'student-1', passwordHash: null },
      });

      await expect(
        service.changePassword(
          {
            sub: 'student-1',
            type: 'student',
            role: 'student',
            iat: Math.floor(Date.now() / 1000) - 11 * 60,
          },
          { newPassword: 'new-password-1' },
        ),
      ).rejects.toThrow('reauth_required');
      expect(students.update).not.toHaveBeenCalled();

      await service.changePassword(
        {
          sub: 'student-1',
          type: 'student',
          role: 'student',
          iat: Math.floor(Date.now() / 1000),
        },
        { newPassword: 'new-password-1' },
      );

      const [id, patch] = students.update.mock.calls[0];
      expect(id).toBe('student-1');
      expect(await bcrypt.compare('new-password-1', patch.passwordHash)).toBe(
        true,
      );
    });

    it('requires the current password when one is set', async () => {
      const { service, users } = makeService({
        userById: {
          id: 'user-1',
          passwordHash: await bcrypt.hash('old-password', 4),
        },
      });
      const auth = {
        sub: 'user-1',
        type: 'user' as const,
        role: 'professor' as const,
      };

      await expect(
        service.changePassword(auth, { newPassword: 'new-password-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.changePassword(auth, {
          currentPassword: 'not-the-old-one',
          newPassword: 'new-password-1',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(users.update).not.toHaveBeenCalled();

      await service.changePassword(auth, {
        currentPassword: 'old-password',
        newPassword: 'new-password-1',
      });
      expect(users.update).toHaveBeenCalledTimes(1);
    });

    it('rejects a QR join token as the caller', async () => {
      const { service } = makeService({});
      await expect(
        service.changePassword(
          { sub: 'guest', type: 'session-join' },
          { newPassword: 'new-password-1' },
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  it('reports login methods on /auth/me', async () => {
    const linkedAt = new Date('2026-11-01T00:00:00Z');
    const { service, socialAccounts } = makeService({
      userById: {
        id: 'user-1',
        email: 'prof@univ.ac.kr',
        name: '김교수',
        role: 'professor',
        passwordHash: 'hash',
      },
      linked: [
        { provider: 'google', email: 'prof@gmail.com', createdAt: linkedAt },
      ],
    });

    const me = await service.getMe({
      sub: 'user-1',
      type: 'user',
      role: 'professor',
    });

    expect(socialAccounts.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1' } }),
    );
    expect(me).toEqual({
      id: 'user-1',
      type: 'user',
      role: 'professor',
      email: 'prof@univ.ac.kr',
      name: '김교수',
      hasPassword: true,
      linkedAccounts: [
        { provider: 'google', email: 'prof@gmail.com', linkedAt },
      ],
    });
    expect(me).not.toHaveProperty('passwordHash');
  });
});
