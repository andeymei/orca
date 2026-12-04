import { describe, expect, it } from 'vitest'

import {
  getPreparedQuickOpenFiles,
  prepareQuickOpenFiles,
  QuickOpenPathRanker,
  rankQuickOpenFiles,
  rankQuickOpenFilesWithTotalCount
} from './quick-open-path-search'

describe('rankQuickOpenFiles', () => {
  it('ranks an authored file ahead of a build artifact with the same name', () => {
    const files = prepareQuickOpenFiles(['build/generated/job.js', 'src/core/job.js'])
    const ranked = rankQuickOpenFiles('job', files, 10).map((result) => result.path)
    expect(ranked).toEqual(['src/core/job.js', 'build/generated/job.js'])
  })

  it('keeps build artifacts reachable when they are the only match', () => {
    const files = prepareQuickOpenFiles(['dist/bundle.js'])
    expect(rankQuickOpenFiles('bundle', files, 10).map((result) => result.path)).toEqual([
      'dist/bundle.js'
    ])
  })

  it('ranks authored files ahead of vendored and generated paths', () => {
    const files = prepareQuickOpenFiles([
      'node_modules/pkg/job.js',
      'third_party/job.cpp',
      'dist/job.js',
      'src/job.ts'
    ])
    const ranked = rankQuickOpenFiles('job', files, 10).map((result) => result.path)
    expect(ranked[0]).toBe('src/job.ts')
    expect(ranked).toHaveLength(4)
  })

  it('keeps an authored file ahead of a better-scoring artifact once the heap is full', () => {
    const files = prepareQuickOpenFiles(['dist/job.js', 'src/j/other/o/b.ts'])
    const ranked = rankQuickOpenFiles('job', files, 1).map((result) => result.path)
    expect(ranked).toEqual(['src/j/other/o/b.ts'])
  })
})

const LIMIT = 3

const listing = [
  'src/main/file-search.ts',
  'src/main/File_Search.test.ts',
  'src/main/filesystem/watcher.ts',
  'src/renderer/QuickOpen.tsx',
  'src/renderer/quick-open/rank.ts',
  'docs/fichier-été.md',
  'docs/fichier-été.md',
  'Docs/README.md',
  'src\\windows\\file_search.ts',
  'packages/a/',
  'zz/other.txt'
]

const keystrokes = [
  '',
  'f',
  'fi',
  'fil',
  'file',
  'file-',
  'file-s',
  'fil',
  'src main',
  'src ma',
  'été',
  'qo',
  'zz'
]

function rankWithPathRanker(
  query: string,
  paths: readonly string[]
): { paths: string[]; totalCount: number } {
  const ranker = new QuickOpenPathRanker(query, LIMIT)
  for (const path of paths) {
    ranker.consider(path)
  }
  return ranker.result()
}

function rankWithPreparedIndex(
  query: string,
  paths: readonly string[]
): { paths: string[]; totalCount: number } {
  const { results, totalCount } = rankQuickOpenFilesWithTotalCount(
    query,
    getPreparedQuickOpenFiles(paths),
    LIMIT
  )
  return { paths: results.map((result) => result.path), totalCount }
}

describe('rankQuickOpenFilesWithTotalCount', () => {
  it('matches the per-path ranker across narrowing and widening keystrokes', () => {
    for (const query of keystrokes) {
      expect(rankWithPreparedIndex(query, listing), query).toEqual(
        rankWithPathRanker(query, listing)
      )
    }
  })

  it('ranks a reloaded listing from its own paths, not the previous listing matches', () => {
    rankWithPreparedIndex('file', listing)
    const reloaded = [
      ...listing.filter((path) => path !== 'src/main/file-search.ts'),
      'zz/file-new.ts'
    ]

    const ranked = rankWithPreparedIndex('file-n', reloaded)

    expect(ranked).toEqual(rankWithPathRanker('file-n', reloaded))
    expect(ranked.paths).toContain('zz/file-new.ts')
    expect(ranked.paths).not.toContain('src/main/file-search.ts')
  })
})

describe('QuickOpenPathRanker', () => {
  it('counts a path once when a tracked and an ignored scan list it', () => {
    const ranker = new QuickOpenPathRanker('job', 32)
    ranker.consider('src/core/job.js')
    ranker.consider('src/core/job.js')
    expect(ranker.result().totalCount).toBe(1)
    expect(ranker.result().paths).toEqual(['src/core/job.js'])
  })
})
