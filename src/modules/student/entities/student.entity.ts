import { Exclude } from 'class-transformer';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('students')
export class Student {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 255 })
  email: string;

  /** Hidden from serialized API responses by ClassSerializerInterceptor. */
  @Exclude()
  /** null 이면 소셜 로그인 전용 계정 (이메일 로그인 불가, 계정 설정에서 비밀번호를 정할 수 있다). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  passwordHash: string | null;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  /** Preferred locale, nullable until the student picks one. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  preferredLocale: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
