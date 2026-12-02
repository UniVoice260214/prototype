import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Material } from './material.entity';

/**
 * 한 페이지의 한 언어 번역. texts[i] 는 material_pages.blocks[i] 의 번역이고,
 * 번역 대상이 아닌 블록(한글 없음)은 null 이다. 같은 언어 학생이 여러 명이어도
 * 번역은 한 번만 한다.
 */
@Entity('material_translations')
@Index(['materialId', 'page', 'locale'], { unique: true })
export class MaterialTranslation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  materialId: string;

  @ManyToOne(() => Material, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'materialId' })
  material: Material;

  @Column({ type: 'int' })
  page: number;

  @Column({ type: 'varchar', length: 16 })
  locale: string;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  texts: (string | null)[];

  @Column({ type: 'varchar', length: 100 })
  model: string;

  @CreateDateColumn()
  createdAt: Date;
}
