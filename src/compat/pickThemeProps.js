// NativeBase calls pick(parent, names) with literal theme prop names.
// Never traverse a path or write prototype keys from the input.
module.exports = (parent, names) => {
  const selected = {}
  if (parent == null) return selected
  for (const key of names) {
    if (typeof key !== 'string' || key === '__proto__' ||
        key === 'constructor' || key === 'prototype') continue
    if (Object.prototype.hasOwnProperty.call(parent, key)) selected[key] = parent[key]
  }
  return selected
}
