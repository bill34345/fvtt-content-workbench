export interface LocalSourceContract {
  id: string;
  files: readonly string[];
  testNames?: readonly string[];
  reason: string;
}

// The historical Ops and candidate contracts moved to their owning repositories.
export const LOCAL_SOURCE_CONTRACTS: readonly LocalSourceContract[] = [];

export function selectSourceContractScope(
  files: readonly string[],
  profile: 'complete' | 'portable',
  basePattern: string,
  contracts: readonly LocalSourceContract[] = LOCAL_SOURCE_CONTRACTS,
): { files: string[]; testNamePattern: string; deferred: readonly LocalSourceContract[] } {
  if (profile !== 'complete' && profile !== 'portable') throw new Error(`Unknown source-contract profile: ${profile}`);
  const normalized = files.map(repositoryPath);
  new RegExp(basePattern);
  if (profile === 'complete') return { files: [...files], testNamePattern: basePattern, deferred: [] };

  const wholeFiles = new Set(contracts.filter(contract => !contract.testNames).flatMap(contract => contract.files));
  const mixedNames = contracts
    .filter(contract => contract.files.some(file => normalized.includes(file)))
    .flatMap(contract => contract.testNames ?? []);
  const exclusion = mixedNames.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return {
    files: files.filter((_file, index) => !wholeFiles.has(normalized[index]!)),
    // The lookahead preserves even an unanchored caller pattern's search semantics.
    testNamePattern: exclusion ? `^(?!(?:${exclusion})$)(?=[\\s\\S]*(?:${basePattern}))` : basePattern,
    deferred: contracts,
  };
}

function repositoryPath(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  if (!normalized || /^[A-Za-z]:|^\//.test(normalized) || /[\0\r\n:]/.test(normalized)
    || normalized.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid repository test path: ${path}`);
  }
  return normalized;
}
