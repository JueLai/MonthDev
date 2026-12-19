/** Agent 运行记录的持久化。 */

import { randomUUID } from 'node:crypto'

import { and, asc, desc, eq, gt, inArray, max, sql } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { agentRunSummaries, agentRunSteps, agentRuns } from '../../db/schema.js'
import type { Dict } from './types.js'

export const ACTIVE_STATUSES = ['queued', 'running']
export const TERMINAL_STATUSES = ['done', 'error', 'stopped']

type RunRow = typeof agentRuns.$inferSelect
type StepRow = typeof agentRunSteps.$inferSelect
type SummaryRow = typeof agentRunSummaries.$inferSelect

function nowIso(): string {
  return new Date().toISOString()
}

function runToDict(row: RunRow): Dict {
  return {
    id: row.id,
    project_id: row.projectId,
    task_id: row.taskId,
    agent_name: row.agentName,
    agent_role: row.agentRole,
    agent_color: row.agentColor,
    status: row.status,
    task_title: row.taskTitle,
    task_snapshot: row.taskSnapshot ?? {},
    model: row.model,
    tokens_in: row.tokensIn,
    tokens_out: row.tokensOut,
    error: row.error,
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    ended_at: row.endedAt,
  }
}

function stepToDict(row: StepRow): Dict {
  return {
    seq: row.seq,
    type: row.type,
    payload: row.payload ?? {},
    created_at: row.createdAt,
  }
}

export interface CreateRunInput {
  projectId: string
  taskId: string
  agent: Dict
  task: Dict
  model: string
}

export function createRun(input: CreateRunInput): Dict {
  const timestamp = nowIso()
  const row: RunRow = {
    id: randomUUID().replace(/-/g, ''),
    projectId: input.projectId,
    taskId: input.taskId,
    agentName: String(input.agent.name ?? ''),
    agentRole: String(input.agent.role ?? ''),
    agentColor: String(input.agent.color ?? '') || 'blue',
    status: 'queued',
    taskTitle: String(input.task.title ?? ''),
    taskSnapshot: input.task,
    model: input.model,
    tokensIn: 0,
    tokensOut: 0,
    error: '',
    createdBy: 'local',
    createdAt: timestamp,
    updatedAt: timestamp,
    endedAt: '',
  }
  db.insert(agentRuns).values(row).run()
  return runToDict(row)
}

export function findActiveRun(projectId: string, taskId: string): Dict | null {
  const row = db
    .select()
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.projectId, projectId),
        eq(agentRuns.taskId, taskId),
        inArray(agentRuns.status, ACTIVE_STATUSES)
      )
    )
    .orderBy(desc(agentRuns.createdAt))
    .limit(1)
    .get()
  return row ? runToDict(row) : null
}

export function getRun(runId: string): Dict | null {
  const row = db.select().from(agentRuns).where(eq(agentRuns.id, runId)).get()
  return row ? runToDict(row) : null
}

export function listRuns(projectId: string, taskId?: string | null, limit = 20): Dict[] {
  const safeLimit = Math.max(1, Math.min(limit, 100))
  const rows = taskId
    ? db
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.projectId, projectId), eq(agentRuns.taskId, taskId)))
        .orderBy(desc(agentRuns.createdAt))
        .limit(safeLimit)
        .all()
    : db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.projectId, projectId))
        .orderBy(desc(agentRuns.createdAt))
        .limit(safeLimit)
        .all()
  return rows.map(runToDict)
}

export interface RunUpdate {
  status?: string
  ended_at?: string
  tokens_in?: number
  tokens_out?: number
  error?: string
}

export function updateRun(runId: string, fields: RunUpdate): void {
  const patch: Partial<RunRow> = { updatedAt: nowIso() }
  if (fields.status !== undefined) patch.status = fields.status
  if (fields.ended_at !== undefined) patch.endedAt = fields.ended_at
  if (fields.tokens_in !== undefined) patch.tokensIn = fields.tokens_in
  if (fields.tokens_out !== undefined) patch.tokensOut = fields.tokens_out
  if (fields.error !== undefined) patch.error = fields.error
  db.update(agentRuns).set(patch).where(eq(agentRuns.id, runId)).run()
}

export function appendStep(runId: string, stepType: string, payload: Dict): Dict {
  const timestamp = nowIso()
  const current = db
    .select({ value: max(agentRunSteps.seq) })
    .from(agentRunSteps)
    .where(eq(agentRunSteps.runId, runId))
    .get()
  const seq = Number(current?.value ?? 0) + 1

  db.insert(agentRunSteps)
    .values({ runId, seq, type: stepType, payload, createdAt: timestamp })
    .run()

  return { seq, type: stepType, payload, created_at: timestamp }
}

export function listSteps(runId: string, afterSeq = 0): Dict[] {
  return db
    .select()
    .from(agentRunSteps)
    .where(and(eq(agentRunSteps.runId, runId), gt(agentRunSteps.seq, afterSeq)))
    .orderBy(asc(agentRunSteps.seq))
    .all()
    .map(stepToDict)
}

export interface SummaryInput {
  runId: string
  projectId: string
  taskId: string
  taskTitle: string
  summary: string
  filesChanged: string[]
  decisions: Dict[]
  openQuestions: string[]
  verification: string
  nextSteps: string
}

export function saveSummary(input: SummaryInput): void {
  const timestamp = nowIso()
  const existing = db
    .select({ runId: agentRunSummaries.runId })
    .from(agentRunSummaries)
    .where(eq(agentRunSummaries.runId, input.runId))
    .get()

  const values: SummaryRow = {
    runId: input.runId,
    projectId: input.projectId,
    taskId: input.taskId,
    taskTitle: input.taskTitle,
    summary: input.summary,
    filesChanged: input.filesChanged,
    decisions: input.decisions,
    openQuestions: input.openQuestions,
    verification: input.verification,
    nextSteps: input.nextSteps,
    createdAt: existing
      ? (db
          .select({ createdAt: agentRunSummaries.createdAt })
          .from(agentRunSummaries)
          .where(eq(agentRunSummaries.runId, input.runId))
          .get()?.createdAt ?? timestamp)
      : timestamp,
  }

  if (existing) {
    db.update(agentRunSummaries)
      .set({
        taskTitle: values.taskTitle,
        summary: values.summary,
        filesChanged: values.filesChanged,
        decisions: values.decisions,
        openQuestions: values.openQuestions,
        verification: values.verification,
        nextSteps: values.nextSteps,
      })
      .where(eq(agentRunSummaries.runId, input.runId))
      .run()
    return
  }
  db.insert(agentRunSummaries).values(values).run()
}

export function searchSummaries(projectId: string, query: string, limit = 8): Dict[] {
  const keyword = `%${query.trim()}%`
  const rows = db
    .select()
    .from(agentRunSummaries)
    .where(
      and(
        eq(agentRunSummaries.projectId, projectId),
        sql`(lower(${agentRunSummaries.summary}) like lower(${keyword})
          or lower(${agentRunSummaries.taskTitle}) like lower(${keyword})
          or lower(${agentRunSummaries.nextSteps}) like lower(${keyword}))`
      )
    )
    .orderBy(desc(agentRunSummaries.createdAt))
    .limit(Math.max(1, Math.min(limit, 20)))
    .all()

  return rows.map((row) => ({
    run_id: row.runId,
    task_id: row.taskId,
    task_title: row.taskTitle,
    summary: row.summary,
    files_changed: row.filesChanged ?? [],
    decisions: row.decisions ?? [],
    open_questions: row.openQuestions ?? [],
    verification: row.verification,
    next_steps: row.nextSteps,
    created_at: row.createdAt,
  }))
}

export function listActiveRuns(): Array<{ id: string; projectId: string }> {
  return db
    .select({ id: agentRuns.id, projectId: agentRuns.projectId })
    .from(agentRuns)
    .where(inArray(agentRuns.status, ACTIVE_STATUSES))
    .all()
}

export function failOrphans(): number {
  const timestamp = nowIso()
  const result = db
    .update(agentRuns)
    .set({
      status: 'error',
      error: '服务重启，运行已中断',
      endedAt: timestamp,
      updatedAt: timestamp,
    })
    .where(inArray(agentRuns.status, ACTIVE_STATUSES))
    .run()
  return Number(result.changes ?? 0)
}
