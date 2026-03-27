import * as typeorm from 'typeorm'
const { Entity, PrimaryGeneratedColumn, Column, Index } = typeorm

@Entity()
@Index(['sessionId', 'mid'], { unique: true })
@Index(['sessionId', 'syncedAt'])
export class ConversationMessageCheckpoint {
  @PrimaryGeneratedColumn()
  id: number

  @Column()
  sessionId: number

  @Column()
  mid: string

  @Column()
  direction: string

  @Column({
    nullable: true
  })
  messageTime?: Date

  @Column()
  syncedAt: Date
}
