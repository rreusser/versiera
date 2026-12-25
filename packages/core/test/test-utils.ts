/**
 * Recursively strip 'range' and 'raw' properties from AST for structural comparison
 */
export function stripSourceInfo(node: unknown): unknown {
  if (node === null || typeof node !== 'object') {
    return node;
  }

  if (Array.isArray(node)) {
    return node.map(stripSourceInfo);
  }

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'range' || key === 'raw') {
      continue; // Skip source info
    }
    result[key] = stripSourceInfo(value);
  }

  return result;
}

/**
 * Verify that a node has proper range coverage
 */
export function verifyRanges(node: unknown): void {
  if (!node || typeof node !== 'object') return;

  if (Array.isArray(node)) {
    node.forEach(verifyRanges);
    return;
  }

  const obj = node as Record<string, unknown>;

  // All syntactic nodes should have a range
  if ('type' in obj && obj.type && !('range' in obj)) {
    throw new Error(`Node type ${obj.type} missing range property`);
  }

  // Verify range is a valid tuple
  if ('range' in obj && obj.range) {
    const range = obj.range;
    if (!Array.isArray(range) || range.length !== 2) {
      throw new Error(`Invalid range format: ${JSON.stringify(range)}`);
    }
    if (range[0] > range[1]) {
      throw new Error(`Invalid range: start > end (${range[0]} > ${range[1]})`);
    }
  }

  // Recursively verify children
  for (const [key, value] of Object.entries(obj)) {
    if (key !== 'range' && key !== 'type') {
      verifyRanges(value);
    }
  }
}
