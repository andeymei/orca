import type { Repo } from '../../../../shared/repository/repo-types'
import { storedNameMatcher } from '../../../../shared/text/typed-name-normalization'
import { runtimePathsEqual } from './runtime-worktree-path-identity'
import { matchRepoRowsByPath } from './workspace-selector-candidates'

/**
 * The repo rows a selector names. The prefix picks the field: id, path or display name; without
 * one, all three are tried.
 */
export function matchRepoRowsBySelector(repos: readonly Repo[], selector: string): Repo[] {
  if (selector.startsWith('id:')) {
    return repos.filter((repo) => repo.id === selector.slice(3))
  }
  if (selector.startsWith('path:')) {
    return repos.filter((repo) => runtimePathsEqual(repo.path, selector.slice(5)))
  }
  if (selector.startsWith('name:')) {
    const matchesName = storedNameMatcher(selector.slice(5))
    return repos.filter((repo) => matchesName(repo.displayName))
  }
  const matchesName = storedNameMatcher(selector)
  return repos.filter(
    (repo) =>
      repo.id === selector ||
      runtimePathsEqual(repo.path, selector) ||
      matchesName(repo.displayName)
  )
}

/**
 * A literal path match wins outright; only when none is found do the stored paths get compared
 * through their realpaths, because git reports a repository's root as its realpath and a path
 * that traverses a symlink then names the same checkout under a different string.
 */
export async function matchRepoRowsBySelectorAsync(
  repos: readonly Repo[],
  selector: string
): Promise<Repo[]> {
  const literal = matchRepoRowsBySelector(repos, selector)
  if (literal.length > 0) {
    return literal
  }
  const candidate = selector.startsWith('path:') ? selector.slice(5) : selector
  return await matchRepoRowsByPath(repos, candidate)
}
