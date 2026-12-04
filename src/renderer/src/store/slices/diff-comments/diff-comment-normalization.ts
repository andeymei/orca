import type { DiffComment } from '../../../../../shared/file-review/diff-comment-types'

/** A persisted comment is untrusted, so every field is read as unknown and narrowed here. */
export function normalizeDiffComment(comment: DiffComment): DiffComment {
  const rawSource = (comment as { source?: unknown }).source
  const source =
    rawSource === 'markdown' || rawSource === 'diff' || rawSource === 'ai-instruction'
      ? rawSource
      : undefined
  const rawStartLine = (comment as { startLine?: unknown }).startLine
  const startLine =
    Number.isInteger(rawStartLine) &&
    typeof rawStartLine === 'number' &&
    rawStartLine >= 1 &&
    rawStartLine <= comment.lineNumber
      ? rawStartLine
      : undefined
  const rawSelectedText = (comment as { selectedText?: unknown }).selectedText
  const selectedText =
    typeof rawSelectedText === 'string' && rawSelectedText.trim().length > 0
      ? rawSelectedText.trim()
      : undefined
  const rawSentAt = (comment as { sentAt?: unknown }).sentAt
  const sentAt =
    typeof rawSentAt === 'number' && Number.isFinite(rawSentAt) && rawSentAt > 0
      ? rawSentAt
      : undefined
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a persisted comment is untrusted, so its field is read as unknown and narrowed below.
  const rawCompletedAt = (comment as { completedAt?: unknown }).completedAt
  const completedAt =
    typeof rawCompletedAt === 'number' && Number.isFinite(rawCompletedAt) && rawCompletedAt > 0
      ? rawCompletedAt
      : undefined
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a persisted comment is untrusted, so its field is read as unknown and narrowed below.
  const rawDispatchedPaneKey = (comment as { dispatchedPaneKey?: unknown }).dispatchedPaneKey
  const dispatchedPaneKey =
    typeof rawDispatchedPaneKey === 'string' && rawDispatchedPaneKey.trim().length > 0
      ? rawDispatchedPaneKey.trim()
      : undefined

  return {
    ...comment,
    ...(source !== undefined ? { source } : {}),
    ...(source === undefined ? { source: undefined } : {}),
    ...(selectedText !== undefined ? { selectedText } : {}),
    ...(selectedText === undefined ? { selectedText: undefined } : {}),
    ...(startLine !== undefined ? { startLine } : {}),
    ...(startLine === undefined ? { startLine: undefined } : {}),
    ...(sentAt !== undefined ? { sentAt } : {}),
    ...(sentAt === undefined ? { sentAt: undefined } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(completedAt === undefined ? { completedAt: undefined } : {}),
    ...(dispatchedPaneKey !== undefined ? { dispatchedPaneKey } : {}),
    ...(dispatchedPaneKey === undefined ? { dispatchedPaneKey: undefined } : {})
  }
}
