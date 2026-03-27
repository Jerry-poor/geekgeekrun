import * as typeorm from 'typeorm'
const { Entity, PrimaryGeneratedColumn, Column, Index } = typeorm

@Entity()
@Index(['platform', 'encryptBossId', 'encryptJobId', 'encryptCurrentUserId'], { unique: true })
@Index(['status', 'updatedAt'])
export class ConversationSession {
  @PrimaryGeneratedColumn()
  id: number

  @Column()
  platform: string

  @Column()
  encryptBossId: string

  @Column()
  encryptJobId: string

  @Column()
  encryptCurrentUserId: string

  @Column()
  openclawThreadId: string

  @Column()
  status: string

  @Column({
    nullable: true
  })
  lastSyncedMid?: string

  @Column({
    nullable: true
  })
  lastInboundAt?: Date

  @Column({
    nullable: true
  })
  lastOutboundAt?: Date

  @Column({
    nullable: true
  })
  lastErrorMessage?: string

  @Column()
  createdAt: Date

  @Column()
  updatedAt: Date
}
