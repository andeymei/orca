import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { RefactorPlan } from '../refactor/refactor-types'

export const RefactorProposeParams = lazyZodSchema(() =>
  z.object({
    worktree: z.string().min(1),
    relativePath: z.string(),
    content: z.string(),
    instruction: z.string().optional()
  })
)

export const RefactorProposeResult = lazyZodSchema(() =>
  z.object({
    jobId: z.string().min(1)
  })
)

export const RefactorJobIdParams = lazyZodSchema(() =>
  z.object({
    jobId: z.string().min(1)
  })
)

export const RefactorStatusResult = lazyZodSchema(() =>
  z.object({
    /** Why: a timeout is worth retrying on its own, so it cannot hide inside 'failed'. */
    state: z.enum(['running', 'done', 'failed', 'timed_out', 'cancelled']),
    progress: z.string(),
    warnings: z.array(z.string())
  })
)

export const RefactorPlanResult = lazyZodSchema(() =>
  z.object({
    plan: RefactorPlan.nullable()
  })
)

export const RefactorApplyParams = lazyZodSchema(() =>
  z.object({
    jobId: z.string().min(1),
    acceptedHunkIds: z.array(z.string().min(1))
  })
)

export const RefactorApplyResult = lazyZodSchema(() =>
  z.object({
    applied: z.array(
      z.object({
        path: z.string().min(1),
        hunksApplied: z.number().int().nonnegative()
      })
    ),
    /** Why: a refusal whose reason the user cannot see is a silent no-op, so the reason travels with the result. */
    refusals: z.array(
      z.object({
        path: z.string().min(1),
        reason: z.string()
      })
    )
  })
)

export const RefactorDiscardResult = lazyZodSchema(() =>
  z.object({
    discarded: z.boolean()
  })
)

export type RefactorProposeParams = z.infer<typeof RefactorProposeParams>
export type RefactorProposeResult = z.infer<typeof RefactorProposeResult>
export type RefactorJobIdParams = z.infer<typeof RefactorJobIdParams>
export type RefactorStatusResult = z.infer<typeof RefactorStatusResult>
export type RefactorPlanResult = z.infer<typeof RefactorPlanResult>
export type RefactorApplyParams = z.infer<typeof RefactorApplyParams>
export type RefactorApplyResult = z.infer<typeof RefactorApplyResult>
export type RefactorDiscardResult = z.infer<typeof RefactorDiscardResult>
