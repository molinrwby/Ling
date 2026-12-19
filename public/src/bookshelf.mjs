export function shelfIds(ids, books) {
  const allowed = new Set(books.map(book => book.id));
  return Array.isArray(ids) ? [...new Set(ids.filter(id => allowed.has(id)))].slice(0, 4) : [];
}

export function rememberBook(ids, id, books) {
  return shelfIds([id, ...(Array.isArray(ids) ? ids : [])], books);
}
