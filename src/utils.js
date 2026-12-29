import { randomUUID, randomBytes } from 'node:crypto';

export const uuid = () => randomUUID();
export const makeFolio = () => 'CH-' + randomBytes(4).toString('hex').toUpperCase();
export const isValidDate = value => {
  if (typeof value !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};
export function overlaps(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}
export function publicProperty(row) {
  return {
    id: row.id, slug: row.slug, name: row.name, description: row.description,
    maxGuests: row.max_guests, bedrooms: row.bedrooms, bathrooms: row.bathrooms,
    basePrice: row.base_price, currency: row.currency, imageUrl: row.image_url,
    amenities: typeof row.amenities === 'string' ? JSON.parse(row.amenities) : (row.amenities ?? [])
  };
}