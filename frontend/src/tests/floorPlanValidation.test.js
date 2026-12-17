import { describe, expect, it } from 'vitest'
import {
  MAX_FILE_SIZE_BYTES,
  formatFileSize,
  validateFloorPlanFile,
} from '../services/floorPlanValidation'

function makeMockFile(name, size, type) {
  return { name, size, type }
}

describe('floorPlanValidation', () => {
  it('accepts JPG, JPEG, PNG, and PDF within 20 MB', () => {
    expect(validateFloorPlanFile(makeMockFile('plan.jpg', 500_000, 'image/jpeg'))).toMatchObject({
      valid: true,
      kind: 'image',
      extension: 'JPG',
    })
    expect(validateFloorPlanFile(makeMockFile('plan.jpeg', 500_000, 'image/jpeg'))).toMatchObject({
      valid: true,
      kind: 'image',
      extension: 'JPEG',
    })
    expect(validateFloorPlanFile(makeMockFile('plan.png', 1_200_000, 'image/png'))).toMatchObject({
      valid: true,
      kind: 'image',
      extension: 'PNG',
    })
    expect(
      validateFloorPlanFile(makeMockFile('blueprint.pdf', MAX_FILE_SIZE_BYTES, 'application/pdf')),
    ).toMatchObject({
      valid: true,
      kind: 'pdf',
      extension: 'PDF',
    })
  })

  it('rejects unsupported extensions and mismatched MIME types', () => {
    const svgResult = validateFloorPlanFile(makeMockFile('plan.svg', 1024, 'image/svg+xml'))
    expect(svgResult.valid).toBe(false)
    expect(svgResult.error).toMatch(/Unsupported file format/i)

    const txtResult = validateFloorPlanFile(makeMockFile('notes.txt', 256, 'text/plain'))
    expect(txtResult.valid).toBe(false)

    const spoofedResult = validateFloorPlanFile(makeMockFile('fake.png', 1024, 'text/plain'))
    expect(spoofedResult.valid).toBe(false)
    expect(spoofedResult.error).toMatch(/MIME type/i)
  })

  it('rejects empty files and files exceeding 20 MB', () => {
    const emptyResult = validateFloorPlanFile(makeMockFile('empty.png', 0, 'image/png'))
    expect(emptyResult.valid).toBe(false)
    expect(emptyResult.error).toMatch(/empty/i)

    const oversized = validateFloorPlanFile(
      makeMockFile('huge.pdf', MAX_FILE_SIZE_BYTES + 1, 'application/pdf'),
    )
    expect(oversized.valid).toBe(false)
    expect(oversized.error).toMatch(/20 MB/i)
  })

  it('formats file sizes cleanly', () => {
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(2048)).toBe('2.0 KB')
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.00 MB')
  })
})
