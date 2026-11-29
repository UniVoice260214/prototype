import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { SlideBlock } from '../translation/slide-text-layout';
import { Material } from './material.entity';

/**
 * 자료 미리보기 PDF 한 페이지의 글자 블록과 위치 (scale=1, 좌상단 원점).
 * 슬라이드 번역의 원문이며, 언어와 무관하게 자료당 한 번만 추출한다.
 */
@Entity('material_pages')
@Index(['materialId', 'page'], { unique: true })
export class MaterialPage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  materialId: string;

  @ManyToOne(() => Material, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'materialId' })
  material: Material;

  /** 1부터 시작 */
  @Column({ type: 'int' })
  page: number;

  @Column({ type: 'real' })
  width: number;

  @Column({ type: 'real' })
  height: number;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  blocks: SlideBlock[];

  @CreateDateColumn()
  createdAt: Date;
}
