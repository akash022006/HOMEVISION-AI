export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024 // 20 MB

export const ACCEPTED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'pdf']

export const EXTENSION_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
}

export const ACCEPT_ATTRIBUTE = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf'

export function getFileExtension(filename = '') {
  const parts = String(filename).trim().toLowerCase().split('.')
  if (parts.length < 2) {
    return ''
  }
  return parts[parts.length - 1]
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B'
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function validateFloorPlanFile(file) {
  if (!file) {
    return { valid: false, error: 'Please select a floor plan file to upload.' }
  }

  const extension = getFileExtension(file.name)
  if (!ACCEPTED_EXTENSIONS.includes(extension)) {
    return {
      valid: false,
      error: `Unsupported file format${extension ? ` (.${extension})` : ''}. Please upload a JPG, JPEG, PNG, or PDF file.`,
    }
  }

  const expectedMime = EXTENSION_TO_MIME[extension]
  const actualMime = (file.type || '').toLowerCase()
  if (actualMime && actualMime !== expectedMime) {
    return {
      valid: false,
      error: `File MIME type (${actualMime}) does not match .${extension.toUpperCase()} format.`,
    }
  }

  if (file.size <= 0) {
    return {
      valid: false,
      error: 'The selected file is empty. Please choose a valid floor plan drawing.',
    }
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size (${formatFileSize(file.size)}) exceeds the 20 MB maximum limit.`,
    }
  }

  return {
    valid: true,
    kind: extension === 'pdf' ? 'pdf' : 'image',
    extension: extension.toUpperCase(),
    mimeType: actualMime || expectedMime,
    formattedSize: formatFileSize(file.size),
  }
}
