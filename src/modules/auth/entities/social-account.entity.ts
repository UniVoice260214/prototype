import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Student } from '../../student/entities/student.entity';
import { User } from '../../user/entities/user.entity';

export const OAUTH_PROVIDERS = ['google', 'naver'] as const;
export type OAuthProviderName = (typeof OAUTH_PROVIDERS)[number];

/**
 * 외부 로그인 제공자 계정과 UniVoice 계정의 연결.
 * userId(admin/professor) 와 studentId 중 정확히 하나만 채워진다 (DB CHECK 제약).
 */
@Entity('social_accounts')
@Index('UQ_social_accounts_provider_user', ['provider', 'providerUserId'], {
  unique: true,
})
export class SocialAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  provider: OAuthProviderName;

  /** 제공자가 준 고유 id (Google `sub`, Naver `response.id`). 이메일은 바뀔 수 있어 키로 쓰지 않는다. */
  @Column({ type: 'varchar', length: 255 })
  providerUserId: string;

  /** 연결 당시 제공자 계정 이메일 (표시용). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  email: string | null;

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'userId' })
  user?: User | null;

  @Column({ type: 'uuid', nullable: true })
  studentId: string | null;

  @ManyToOne(() => Student, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'studentId' })
  student?: Student | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
