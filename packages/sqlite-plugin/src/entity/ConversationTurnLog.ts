import * as typeorm from 'typeorm'
const { Entity, PrimaryGeneratedColumn, Column, Index } = typeorm

@Entity()
@Index(['sessionId', 'triggerMessageMid'])
@Index(['status', 'createdAt'])
export class ConversationTurnLog {
  @PrimaryGeneratedColumn()
  id: number

  @Column()
  sessionId: number

  @Column()
  triggerMessageMid: string

  @Column({
    nullable: true
  })
  openclawRunId?: string

  @Column()
  decisionAction: string

  @Column({
    nullable: true
  })
  replyText?: string

  @Column({
    type: 'float',
    nullable: true
  })
  confidence?: number

  @Column()
  status: string

  @Column({
    nullable: true
  })
  errorMessage?: string

  @Column()
  createdAt: Date
}
