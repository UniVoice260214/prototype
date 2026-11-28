import { Exclude } from 'class-transformer';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Professor } from '../../professor/entities/professor.entity';

export type UserRole = 'admin' | 'professor';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 255 })
  email: string;

  /** Hidden from serialized API responses. */
  @Exclude()
  /** null 이면 소셜 로그인 전용 계정 (이메일 로그인 불가, 계정 설정에서 비밀번호를 정할 수 있다). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  passwordHash: string | null;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'enum', enum: ['admin', 'professor'] })
  role: UserRole;

  @OneToOne(() => Professor, (professor) => professor.user)
  professor?: Professor;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
