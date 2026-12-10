'use strict';

/**
 * Free-text search over published listings.
 * Matches name, suburb, postcode, address and type label.
 */
function searchPublished(db, { q, type, country, limit = 100 } = {}) {
  const where = ["status = 'published'", "name NOT LIKE '[SAMPLE]%'"];
  const params = {};

  if (type) {
    where.push('type = @type');
    params.type = type;
  }
  if (country) {
    where.push('country = @country');
    params.country = String(country).toUpperCase();
  }
  const term = (q || '').trim();
  if (term) {
    where.push(`(
      name LIKE @like OR
      suburb LIKE @like OR
      postcode LIKE @like OR
      address LIKE @like OR
      state LIKE @like OR
      type LIKE @like
    )`);
    params.like = `%${term}%`;
  }

  let sql = `SELECT * FROM listings WHERE ${where.join(' AND ')}
             ORDER BY name COLLATE NOCASE ASC`;
  if (limit) {
    sql += ' LIMIT @limit';
    params.limit = Number(limit);
  }
  return db.prepare(sql).all(params);
}

module.exports = { searchPublished };
