function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatPhotoFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `coco-land-of-the-dead-${year}${month}${day}-${hours}${minutes}${seconds}.png`;
}
