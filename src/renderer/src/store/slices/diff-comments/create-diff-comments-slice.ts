import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { StateCreator } from 'zustand'
import type { AppState } from '../../types'
import type { DiffComment } from '../../../../../shared/file-review/diff-comment-types'
import {
  createDeliveredDiffCommentMatcher,
  filterRevisionsStillListed,
  type DiffCommentDeliverySnapshot
} from '../../../../../shared/file-review/diff-comment-mutation'
import {
  diffCommentSendKey,
  holdNotesForSend
} from '@/components/notes/delivery/notes-send-in-flight'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  isAiInstructionComment,
  isMarkdownComment,
  onlyAiInstructionComments,
  withoutAiInstructionComments
} from '@/lib/source-control/review/comments/diff-comment-compat'
import {
  enqueueDiffCommentPersist,
  mutateDiffComments,
  type DiffCommentMutation
} from './diff-comment-persistence'
import { normalizeDiffComment } from './diff-comment-normalization'
import { enqueueDeliveredDiffCommentCleanup } from './diff-comment-delivery-cleanup'
import { selectWorktreeDiffCommentsOrEmpty } from './worktree-diff-comments-selector'
import { showClearNotesFailedToast } from './clear-notes-failed-toast'
import {
  dismissSentNotesStillListedToast,
  showSentNotesStillListedToast
} from './sent-notes-still-listed-toast'
import { readOwnedDiffComments, type DiffCommentOwner } from './diff-comment-owner'
import { createAiInstructionRecordActions } from './ai-instruction-record-actions'
import type { AiInstructionRecordActions } from './ai-instruction-record-actions'

/** An action that writes into the notes of one copy. */
type OwnedNoteAction<Args extends unknown[], Result = boolean> = (
  owner: DiffCommentOwner,
  ...args: Args
) => Promise<Result>

export type DiffCommentsSlice = AiInstructionRecordActions & {
  getDiffComments: (worktreeId: string | null | undefined) => DiffComment[]
  getAiInstructionComments: (worktreeId: string | null | undefined) => DiffComment[]
  addDiffComment: (
    owner: DiffCommentOwner,
    input: Omit<DiffComment, 'id' | 'createdAt'>
  ) => Promise<DiffComment | null>
  updateDiffComment: OwnedNoteAction<[commentId: string, body: string]>
  clearDeliveredDiffComments: OwnedNoteAction<[comments: readonly DiffCommentDeliverySnapshot[]]>
  markDiffCommentsSent: OwnedNoteAction<[commentIds: readonly string[], sentAt?: number]>
  deleteDiffComment: OwnedNoteAction<[commentId: string], void>
  /** Removes the listed notes that still exist; notes added since the list was taken stay. */
  deleteDiffCommentsByIds: OwnedNoteAction<[commentIds: readonly string[]]>
  /** Removes every note of the copy; the instruction records are not notes and stay. */
  clearDiffComments: OwnedNoteAction<[options?: DiffCommentsClearOptions]>
  /** Removes the notes of one file; the instruction records are not notes and stay. */
  clearDiffCommentsForFile: OwnedNoteAction<[filePath: string, options?: DiffCommentsClearOptions]>
}

export type DiffCommentsClearOptions = { keepMarkdownNotes?: boolean }

export type { DiffCommentDeliverySnapshot } from '../../../../../shared/file-review/diff-comment-mutation'

// Exact snapshots whose host removal is queued or running, so a repeated success report adds no second command.
const cleanupsInFlight = new Set<string>()

function markDeliveredDiffCommentsSent(
  set: Parameters<StateCreator<AppState>>[0],
  get: () => AppState,
  owner: DiffCommentOwner,
  snapshots: readonly DiffCommentDeliverySnapshot[]
): void {
  const sentAt = Date.now()
  const isDelivered = createDeliveredDiffCommentMatcher(snapshots)
  const mutation = mutateDiffComments(set, owner, (existing) => {
    let changed = false
    const next = existing.map((note) => {
      // Only the delivered revision: a note edited since keeps its new text sendable.
      if (note.sentAt || !isDelivered(note)) {
        return note
      }
      changed = true
      return { ...note, sentAt }
    })
    return changed ? next : null
  })
  if (mutation) {
    enqueueDiffCommentPersist(set, owner.worktreeId, get, mutation).catch((err: unknown) => {
      console.error('Failed to persist diff comments:', err)
    })
  }
}

// Why: best-effort telemetry runs only after the note is on disk, so a throw here must not report a failed save.
function recordReviewNoteInteraction(get: () => AppState): void {
  try {
    get().recordFeatureInteraction?.('review-notes')
  } catch (err) {
    console.error('Failed to record review-notes interaction:', err)
  }
}

// Why: a copy gone since the user acted fails once, never on another copy. Add and clear callers already report their failures.
function reportLostDiffCommentOwner(action: 'save' | 'clear'): void {
  console.error('Review notes were not changed: the workspace copy they belong to is gone.')
  if (action === 'clear') {
    showClearNotesFailedToast()
    return
  }
  toast.error(translate('auto.components.editor.diffCommentSaveFailed', 'Failed to save comment'))
}

/** Writes the notes to their copy; false means the copy did not take them. */
async function persistDiffCommentMutation(
  set: Parameters<StateCreator<AppState>>[0],
  get: () => AppState,
  owner: DiffCommentOwner,
  mutation: DiffCommentMutation
): Promise<boolean> {
  try {
    await enqueueDiffCommentPersist(set, owner.worktreeId, get, mutation)
    return true
  } catch (err) {
    console.error('Failed to persist diff comments:', err)
    return false
  }
}

/** Removes the notes the predicate drops; the instruction records are not notes and stay. */
async function removeOwnedNotes(
  set: Parameters<StateCreator<AppState>>[0],
  get: () => AppState,
  owner: DiffCommentOwner,
  keeps: (comment: DiffComment) => boolean
): Promise<boolean> {
  if (!readOwnedDiffComments(get(), owner)) {
    return false
  }
  const result = mutateDiffComments(set, owner, (existing) => {
    const next = existing.filter(keeps)
    return next.length === existing.length ? null : next
  })
  if (!result) {
    return true
  }
  return persistDiffCommentMutation(set, get, owner, result)
}

export const createDiffCommentsSlice: StateCreator<AppState, [], [], DiffCommentsSlice> = (
  set,
  get
) => ({
  ...createAiInstructionRecordActions(set, get),

  // Why the shared selector: rendered surfaces and actions must read the same twin's notes, minus the instruction records that are not notes.
  getDiffComments: (worktreeId) =>
    withoutAiInstructionComments(selectWorktreeDiffCommentsOrEmpty(get(), worktreeId)),

  /** The instruction records of a workspace; the only read that shows them. */
  getAiInstructionComments: (worktreeId) =>
    onlyAiInstructionComments(selectWorktreeDiffCommentsOrEmpty(get(), worktreeId)),

  addDiffComment: async (owner, input) => {
    if (!readOwnedDiffComments(get(), owner) || owner.worktreeId !== input.worktreeId) {
      return null
    }
    const comment: DiffComment = normalizeDiffComment({
      ...input,
      id: createNonSecureContextUuid(),
      createdAt: Date.now()
    })
    const result = mutateDiffComments(set, owner, (existing) => [...existing, comment])
    if (!result) {
      return null
    }
    if (!(await persistDiffCommentMutation(set, get, owner, result))) {
      return null
    }
    recordReviewNoteInteraction(get)
    return comment
  },

  updateDiffComment: async (owner, commentId, body) => {
    if (!readOwnedDiffComments(get(), owner)) {
      reportLostDiffCommentOwner('save')
      return false
    }
    // Why: reject an empty edit so we never save a note that renders as a blank card; false means "not committed", keep the editor open.
    const trimmed = body.trim()
    if (!trimmed) {
      return false
    }

    // Missing notes return false to keep draft; unchanged body returns true to close editor without mutation.
    const existing = readOwnedDiffComments(get(), owner) ?? []
    const existingIdx = existing.findIndex((c) => c.id === commentId)
    if (existingIdx === -1) {
      return false
    }
    if (existing[existingIdx].body === trimmed) {
      return true
    }

    const result = mutateDiffComments(set, owner, (current) => {
      const idx = current.findIndex((c) => c.id === commentId)
      if (idx === -1) {
        return null
      }
      if (current[idx].body === trimmed) {
        return null
      }
      const next = current.slice()
      // Why: editing a sent note makes the agent's copy stale, so reset sentAt to re-queue it for the next Send.
      next[idx] = { ...current[idx], body: trimmed, sentAt: undefined }
      return next
    })
    if (!result) {
      // Why: comment vanished or the same body was already written between pre-check and set; treat as success so the editor closes.
      return true
    }
    return persistDiffCommentMutation(set, get, owner, result)
  },

  clearDeliveredDiffComments: async (owner, comments) => {
    const shown = readOwnedDiffComments(get(), owner)
    if (!shown) {
      reportLostDiffCommentOwner('clear')
      return false
    }
    // Why: some launch paths report one success twice; only unchanged notes not already being removed need the host.
    const pending = filterRevisionsStillListed(
      comments.filter((snapshot) => !cleanupsInFlight.has(diffCommentSendKey(owner, snapshot))),
      shown
    )
    if (pending.length === 0) {
      return true
    }
    const keys = pending.map((note) => diffCommentSendKey(owner, note))
    for (const key of keys) {
      cleanupsInFlight.add(key)
    }
    const outcome = enqueueDeliveredDiffCommentCleanup(set, get, owner, pending).then(
      () => {
        dismissSentNotesStillListedToast()
        return true
      },
      (err: unknown) => {
        console.error('Failed to remove delivered review notes:', err)
        // Why: the recipient already has these notes. Mark them sent before the hold releases so they never
        // return to Send; an edit clears the mark, and Remove asks the host again.
        markDeliveredDiffCommentsSent(set, get, owner, pending)
        showSentNotesStillListedToast(() => void get().clearDeliveredDiffComments(owner, pending))
        return false
      }
    )
    holdNotesForSend(keys, outcome)
    const ok = await outcome
    for (const key of keys) {
      cleanupsInFlight.delete(key)
    }
    if (ok) {
      recordReviewNoteInteraction(get)
    }
    return ok
  },

  markDiffCommentsSent: async (owner, commentIds, sentAt = Date.now()) => {
    if (!readOwnedDiffComments(get(), owner)) {
      return false
    }
    if (commentIds.length === 0) {
      return true
    }
    const ids = new Set(commentIds)
    const result = mutateDiffComments(set, owner, (existing) => {
      const next = existing.map((comment) =>
        ids.has(comment.id) && comment.sentAt !== sentAt ? { ...comment, sentAt } : comment
      )
      return next.some((comment, i) => comment !== existing[i]) ? next : null
    })
    if (!result) {
      return true
    }
    if (!(await persistDiffCommentMutation(set, get, owner, result))) {
      return false
    }
    recordReviewNoteInteraction(get)
    return true
  },

  deleteDiffComment: async (owner, commentId) => {
    if (!readOwnedDiffComments(get(), owner)) {
      reportLostDiffCommentOwner('clear')
      return
    }
    await removeOwnedNotes(set, get, owner, (comment) => comment.id !== commentId)
  },

  deleteDiffCommentsByIds: async (owner, commentIds) => {
    const ids = new Set(commentIds)
    return removeOwnedNotes(
      set,
      get,
      owner,
      (comment) =>
        // Why: instruction records are not review notes; clearing notes must not reset their state.
        isAiInstructionComment(comment) || !ids.has(comment.id)
    )
  },

  clearDiffComments: async (owner, options) =>
    removeOwnedNotes(
      set,
      get,
      owner,
      (comment) =>
        // Why: instruction records are not review notes; clearing notes must not reset their state.
        isAiInstructionComment(comment) ||
        (options?.keepMarkdownNotes === true && isMarkdownComment(comment))
    ),

  clearDiffCommentsForFile: async (owner, filePath, options) =>
    removeOwnedNotes(
      set,
      get,
      owner,
      (comment) =>
        comment.filePath !== filePath ||
        // Why: instruction records are not review notes; clearing notes must not reset their state.
        isAiInstructionComment(comment) ||
        (options?.keepMarkdownNotes === true && isMarkdownComment(comment))
    )
})
