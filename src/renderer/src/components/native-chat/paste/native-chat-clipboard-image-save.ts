import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translate } from '@/i18n/i18n'
import { basename } from '@/lib/path'
import { landWorkspaceAttachments } from '@/runtime/files/imports/workspace-attachment-landing'
import { setNativeChatPasteFailure } from '../composer/controls/native-chat-composer-notice'
import {
  nativeChatAttachFailedNotice,
  nativeChatLocalAttachmentUnsupportedNotice
} from '../attachments/intake/native-chat-attachment-notices'
import { prepareNativeChatSessionAttachmentUpload } from '../attachments/uploads/native-chat-session-attachment-upload'
import { nativeChatAttachmentLandingTargetFor } from '../attachments/uploads/native-chat-attachment-landing-target'
import type { NativeChatAttachmentOwner } from '../attachments/uploads/native-chat-attachment-owner'
import type { NativeChatAttachmentLandingTarget } from '../attachments/uploads/native-chat-attachment-landing-target'

type ClipboardImageOwner =
  | Extract<NativeChatAttachmentOwner, { kind: 'local' | 'runtime-session' }>
  | { kind: 'remote'; clipboardImageEnvironmentId: string }

export function nativeChatImagePasteFailedNotice(): string {
  return translate('components.native-chat.composer.imagePasteFailed', 'Image paste failed.')
}

/** Owners whose attachment path is a file this client can write right now. */
export function ownerAcceptsClipboardImage(
  owner: NativeChatAttachmentOwner
): owner is ClipboardImageOwner {
  return (
    owner.kind === 'local' ||
    owner.kind === 'runtime-session' ||
    (owner.kind === 'remote' && Boolean(owner.clipboardImageEnvironmentId))
  )
}

/** Save locally or in the paired chat store after checking server support. */
async function clipboardImageSaveArgs(
  owner: ClipboardImageOwner,
  landsInWorkspace: boolean
): Promise<
  | { ok: true; args: Parameters<typeof window.api.ui.saveClipboardImageAsTempFile>[0] }
  | { ok: false; notice: string; cause: NativeChatClipboardImageFailureCause }
> {
  // The workspace copy carries the bytes to the host that owns the workspace, so the image
  // only has to reach this machine first.
  if (landsInWorkspace) {
    return { ok: true, args: {} }
  }
  if (owner.kind === 'local') {
    return {
      ok: true,
      args: {
        forNativeChatDraft: true,
        ...(owner.structuredSessionId ? { forStructuredChat: true } : {})
      }
    }
  }
  // A terminal-backed chat's agent reads the path from the server's own temp dir, as a terminal paste does.
  if (owner.kind === 'remote') {
    return { ok: true, args: { runtimeEnvironmentId: owner.clipboardImageEnvironmentId } }
  }
  const prepared = await prepareNativeChatSessionAttachmentUpload(owner)
  if (!prepared.ok) {
    return { ...prepared, cause: 'serverTooOld' }
  }
  const { environmentId, ...agentSessionAttachment } = prepared.target
  return { ok: true, args: { runtimeEnvironmentId: environmentId, agentSessionAttachment } }
}

/** `serverTooOld`: the chat's paired server keeps no attachments, so it could never take one. */
export type NativeChatClipboardImageFailureCause = 'serverTooOld' | 'failed'

/** Copy the saved image into the workspace that owns the chat and report the path it landed at. */
async function landClipboardImage(
  tempPath: string,
  target: NativeChatAttachmentLandingTarget,
  report: { setNotice: (notice: string, cause: NativeChatClipboardImageFailureCause) => void }
): Promise<{ status: 'saved'; tempPath: string } | { status: 'failed' }> {
  const name = basename(tempPath)
  try {
    const result = await landWorkspaceAttachments({
      sourcePaths: [tempPath],
      workspacePath: target.workspacePath,
      worktreeId: target.worktreeId,
      runtimeEnvironmentId: target.runtimeEnvironmentId,
      connectionId: target.connectionId,
      expectedExecutionHostId: target.expectedExecutionHostId,
      expectedSshTargetId: target.expectedSshTargetId,
      expectedSshConnectionGeneration: target.expectedSshConnectionGeneration
    })
    const landed = result.copied[0]?.workspacePath
    if (!landed) {
      const reason = result.failed[0]?.reason ?? result.skipped[0]?.reason ?? ''
      report.setNotice(nativeChatAttachFailedNotice([name], reason), 'failed')
      return { status: 'failed' }
    }
    return { status: 'saved', tempPath: landed }
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    report.setNotice(nativeChatAttachFailedNotice([name], reason), 'failed')
    return { status: 'failed' }
  }
}

/** Save the clipboard image where the owner's agent can read it. Every failure is reported. */
export async function saveNativeChatClipboardImage(
  owner: NativeChatAttachmentOwner,
  report: {
    /** `errorText`: the failure's own words, kept apart from Orca's notice. */
    setNotice: (
      notice: string,
      cause: NativeChatClipboardImageFailureCause,
      errorText?: string
    ) => void
    /** The image has somewhere to go, now that any server it goes to has said it takes one. */
    ready?: () => void
    /** The paste event's picture; saved instead of re-reading the clipboard. */
    eventImage?: Blob
  },
  landingTarget?: NativeChatAttachmentLandingTarget | null
): Promise<{ status: 'saved'; tempPath: string } | { status: 'empty' | 'failed' }> {
  if (!ownerAcceptsClipboardImage(owner)) {
    report.setNotice(nativeChatLocalAttachmentUnsupportedNotice(), 'failed')
    return { status: 'failed' }
  }
  // The workspace copy only serves the host that owns the workspace, so it needs an owner there.
  const landing = nativeChatAttachmentLandingTargetFor(owner, landingTarget ?? null)
  try {
    const target = await clipboardImageSaveArgs(owner, landing !== null)
    if (!target.ok) {
      report.setNotice(target.notice, target.cause)
      return { status: 'failed' }
    }
    report.ready?.()
    // Electron IPC cannot clone a Blob; desktop reads the native clipboard instead.
    const eventImage = isWebClientLocation() ? report.eventImage : undefined
    const tempPath = await window.api.ui.saveClipboardImageAsTempFile(
      eventImage ? { ...target.args, eventImage } : target.args
    )
    if (!tempPath) {
      return { status: 'empty' }
    }
    return landing
      ? await landClipboardImage(tempPath, landing, report)
      : { status: 'saved', tempPath }
  } catch (error) {
    // Report failed saves; silent SSH disconnects would look like a broken paste.
    setNativeChatPasteFailure(
      (notice, errorText) => {
        if (notice !== null) {
          report.setNotice(notice, 'failed', errorText)
        }
      },
      error,
      nativeChatImagePasteFailedNotice()
    )
    return { status: 'failed' }
  }
}

/** With accompanying text, quietly omit image upload on unsupported servers while preserving the text paste. */
export function saveNativeChatPastedClipboardImage(
  owner: NativeChatAttachmentOwner,
  paste: {
    besideText: boolean
    canNotify: () => boolean
    setNotice: (notice: string, errorText?: string) => void
    ready?: () => void
    eventImage?: Blob
  },
  landingTarget?: NativeChatAttachmentLandingTarget | null
): ReturnType<typeof saveNativeChatClipboardImage> {
  return saveNativeChatClipboardImage(
    owner,
    {
      ready: paste.ready,
      eventImage: paste.eventImage,
      setNotice: (notice, cause, errorText) => {
        if ((cause === 'serverTooOld' && paste.besideText) || !paste.canNotify()) {
          return
        }
        if (errorText) {
          paste.setNotice(notice, errorText)
        } else {
          paste.setNotice(notice)
        }
      }
    },
    landingTarget
  )
}
