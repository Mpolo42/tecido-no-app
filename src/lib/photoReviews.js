// Fetch only the authorized status page(s). Never substitute a partial review list.
export async function reviewIndex(client, id, signal, staff) {
  const index = new Map();
  for (let offset = 0; ; offset += 200) {
    const { data, error } = await client.rpc('photo_review_status', { p_patient_id: id })
      .order('photo_id').range(offset,offset+199).abortSignal(signal);
    if (error || !Array.isArray(data)) return null;
    for (const row of data) {
      if (!row?.photo_id || index.has(row.photo_id)) return null;
      index.set(row.photo_id,{
        requested: row.requested === true, reviewed: row.reviewed === true,
        review: staff === true && row.reviewed === true ? row.review : null,
      });
    }
    if (data.length<200) return index;
  }
}

export async function requestReview(client, id) {
  const { error, data } = await client.rpc('request_photo_review', {p_photo_id:id});
  if (error || data!==true) throw new Error('Não foi possível solicitar revisão. Atualize o histórico e tente novamente.');
}

export async function saveReview(client, id, {date,area,review}) {
  const { error, data } = await client.rpc('save_photo_review',{
    p_photo_id:id, p_captured_on:date, p_area_cm2:area, p_review:review,
  });
  if (error || data!==true) throw new Error('Não foi possível salvar a revisão. Confira a data, a marcação e se o código da visita já foi usado em outro dia. Atualize o histórico se o problema continuar.');
}

export function groupByVisit(photos) {
  // A history belongs to exactly one lesion. Group views by capture day + optional visit.
  const groups = new Map();
  for (const photo of photos) {
    const key = [photo.captured_on,photo.review?.visit].join('|');
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(photo);
  }
  return [...groups.values()];
}

// Never mix unreviewed automatic outlines with a confirmed visual outline.
export function comparisonMode(series, staff) {
  if (series.length !== 3) return 'automatic';
  if (series.every(photo => photo.area_cm2 != null)) return 'measured';
  if (!series.some(photo => photo.reviewed && photo.area_cm2 == null)) return 'automatic';
  if (staff === true && series.every(photo => photo.reviewed && photo.review)) return 'reviewed';
  return 'pending';
}
