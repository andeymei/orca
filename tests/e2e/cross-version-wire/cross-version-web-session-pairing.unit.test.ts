import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { beforeAll, describe, expect, it } from 'vitest'
import { DeviceRegistry } from '../../../src/main/runtime/rpc/server/pairing/device-registry'

import type { DeviceEntry } from '../../../src/main/runtime/rpc/server/pairing/device-entry'
import { DEVICE_REGISTRY_FILENAME } from '../../../src/main/runtime/rpc/server/pairing/mobile-pairing-files'
import {
  importReleaseCheckoutModule,
  materializeReleaseCheckout
} from './release-checkouts/release-checkout'

// Across downgrade, preserve ephemeral key rows; only hosts advertising the capability may receive session-only registration.
// This host persists a hash of the bearer token instead of the token itself, so a released host cannot
// authenticate a token this host minted — it still keeps the rows, and this host still reads a released host's token.
// The last release without session-only keys; a newer baseline would itself drop the row.
const PRE_EPHEMERAL_REF = 'v1.4.224'
const SUITE_TIMEOUT_MS = 180_000

type RegistryLike = {
  validateToken(token: string): { deviceId: string } | null
  updateLastSeen(deviceId: string): void
  addDevice(name: string, scope: string): { deviceId: string; token: string }
}

let ReleasedRegistry: new (userDataPath: string) => RegistryLike

beforeAll(async () => {
  const checkout = await materializeReleaseCheckout(PRE_EPHEMERAL_REF)
  const registryModule = await importReleaseCheckoutModule(
    checkout,
    'src/main/runtime/rpc/server/pairing/device-registry.ts'
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the pinned release's DeviceRegistry class; a changed shape fails the assertions below.
  ReleasedRegistry = registryModule.DeviceRegistry as typeof ReleasedRegistry
}, SUITE_TIMEOUT_MS)

describe('cross-version: session-only browser rows', () => {
  it('a released registry keeps the session row and token rows; it cannot authenticate a token this host minted', () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-xv-web-session-'))
    const current = new DeviceRegistry(userDataPath)
    const legacy = current.addDevice('Browser', 'runtime')
    current.updateLastSeen(legacy.deviceId)
    const keyB64 = Buffer.from(nacl.sign.keyPair().publicKey).toString('base64')
    const session = current.forkDeviceKey(legacy.deviceId, keyB64, 'Tab', { ephemeral: true })

    const released = new ReleasedRegistry(userDataPath)
    // This host persists only a hash of the bearer token, so the released registry has nothing to compare.
    expect(released.validateToken(legacy.token)).toBeNull()
    released.updateLastSeen(legacy.deviceId)
    const rows: DeviceEntry[] = JSON.parse(
      readFileSync(join(userDataPath, DEVICE_REGISTRY_FILENAME), 'utf8')
    )
    expect(rows.find((row) => row.deviceId === session.deviceId)).toMatchObject({
      ephemeral: true,
      devicePublicKeyB64: keyB64
    })
    expect(rows.find((row) => row.deviceId === session.deviceId)?.token).toBeUndefined()

    const restarted = new DeviceRegistry(userDataPath)
    expect(restarted.getDevice(session.deviceId)).toBeNull()
    expect(restarted.validateToken(legacy.token)?.deviceId).toBe(legacy.deviceId)
  })

  it('this host still authenticates a token a released host minted', () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-xv-web-session-'))
    const released = new ReleasedRegistry(userDataPath)
    const legacy = released.addDevice('Phone', 'runtime')
    const rows: DeviceEntry[] = JSON.parse(
      readFileSync(join(userDataPath, DEVICE_REGISTRY_FILENAME), 'utf8')
    )
    expect(rows.find((row) => row.deviceId === legacy.deviceId)?.token).toBe(legacy.token)

    const current = new DeviceRegistry(userDataPath)
    expect(current.validateToken(legacy.token)?.deviceId).toBe(legacy.deviceId)
  })
})
