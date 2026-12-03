/** Save `url` (a data: or blob: URL) as `filename` via a throwaway link. */
export function downloadUrl(url: string, filename: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

/** Save `bytes` as `filename`. */
export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  try {
    downloadUrl(url, filename)
  }
  finally {
    URL.revokeObjectURL(url)
  }
}
