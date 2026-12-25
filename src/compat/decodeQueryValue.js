// query-string 7 expects a CommonJS function with form-style '+' handling.
// Decode once. Treat malformed input as text without recursively retrying it.
module.exports = (value) => {
  const text = value.replace(/\+/g, ' ')
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
