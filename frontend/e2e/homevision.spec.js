import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SAMPLE_JPG_PATH = path.resolve(__dirname, '../src/assets/projects/villa-horizon.jpg')
const REAL_PLAN_PATH = path.resolve(__dirname, '../../backend/tests/fixtures/sample_floor_plan.jpg')

// Minimal valid 1x1 PNG buffer
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=',
  'base64',
)

// Minimal valid PDF buffer
const TINY_PDF_BUFFER = Buffer.from(
  '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
  'utf-8',
)

let seqCounter = 0
function uniqueEmail(prefix) {
  seqCounter += 1
  return `${prefix}-${Date.now()}-${seqCounter}@homevision.ai`
}

async function registerAndSignInViaUi(page, prefix, displayName = 'Studio Architect') {
  const email = uniqueEmail(prefix)
  const password = 'StudioPassword!123'
  await page.goto('/register')
  await page.getByLabel(/studio or architect name/i).fill(displayName)
  await page.getByLabel(/email address/i).fill(email)
  await page.getByLabel(/^password$/i).fill(password)
  await page.getByLabel(/confirm password/i).fill(password)
  await page.getByRole('button', { name: /create account/i }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByText(/you do not have any projects yet/i)).toBeVisible()
  return { email, password, displayName }
}

test.describe('HOMEVISION AI End-to-End QA Suite', () => {
  test('verifies landing, dashboard, sidebar links, upload validation, and full 2D editor workflow with zero console/network errors', async ({
    page,
  }) => {
    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      pageErrors.push(err.message)
    })
    page.on('requestfailed', (req) => {
      if (req.url().startsWith('chrome-extension://')) {
        return
      }
      networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'failed'}`)
    })
    page.on('response', (res) => {
      if (res.status() >= 400) {
        networkErrors.push(`${res.status()} ${res.url()}`)
      }
    })

    // 1. Landing page loads & protected dashboard redirects unauthenticated users
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'HOMEVISION AI' })).toBeVisible()
    await expect(page.getByRole('link', { name: /open dashboard/i })).toBeVisible()

    await page.getByRole('link', { name: /open dashboard/i }).click()
    await expect(page).toHaveURL(/\/login$/)

    // 2. Register and land on authenticated Dashboard
    await registerAndSignInViaUi(page, 'e2e1', 'Sunset Studio')
    await expect(page.getByRole('heading', { name: 'Welcome to HOMEVISION AI' })).toBeVisible()
    await expect(page.getByText('Total Projects')).toBeVisible()
    await expect(page.getByText('Completed Models')).toBeVisible()
    await expect(page.getByText('Processing Projects')).toBeVisible()
    await expect(page.getByText('Archived Designs')).toBeVisible()

    // Create a user-owned project directly on Dashboard and verify its thumbnail loads
    await page.getByLabel('New project name').fill('Villa Horizon')
    await page.getByRole('button', { name: /create project/i }).click()
    const villaImg = page.getByAltText('Villa Horizon')
    await villaImg.scrollIntoViewIfNeeded()
    await expect(villaImg).toBeVisible()
    await expect
      .poll(() => villaImg.evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true)

    // 3. All sidebar navigation links work
    const sidebarChecks = [
      { name: 'New Project', url: /\/dashboard\/new-project$/, heading: 'Upload Your Floor Plan' },
      {
        name: 'Upload Floor Plan',
        url: /\/dashboard\/upload-floor-plan$/,
        heading: 'Upload Your Floor Plan',
      },
      { name: 'My Projects', url: /\/dashboard\/projects$/, heading: 'All Architectural Projects' },
      { name: 'Floor Plan Library', url: /\/dashboard\/floor-plans$/, heading: 'Floor Plan Library' },
      { name: '3D Workspace', url: /\/dashboard\/workspace-3d$/, heading: '3D Workspace' },
      { name: 'Interior Design', url: /\/dashboard\/interior$/, heading: 'Interior Design' },
      { name: 'Exterior Design', url: /\/dashboard\/exterior$/, heading: 'Exterior Design' },
      { name: 'Settings', url: /\/dashboard\/settings$/, heading: 'Settings' },
      { name: 'Dashboard', url: /\/dashboard$/, heading: 'Welcome to HOMEVISION AI' },
    ]

    const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
    for (const item of sidebarChecks) {
      await sidebar.getByRole('link', { name: item.name, exact: true }).click()
      await expect(page).toHaveURL(item.url)
      await expect(page.getByRole('heading', { name: item.heading }).first()).toBeVisible()
    }

    // Also verify Back to Landing Page link and return to Upload Floor Plan
    await page.getByRole('link', { name: /back to landing page/i }).click()
    await expect(page).toHaveURL(/\/$/)
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await sidebar.getByRole('link', { name: 'Upload Floor Plan', exact: true }).click()

    // 4, 5, 6. File upload: JPG, PNG, PDF, unsupported rejection, >20 MB rejection
    const fileInput = page.getByLabel('Choose floor plan file')

    // Reject unsupported file
    await fileInput.setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not a floor plan'),
    })
    await expect(page.getByRole('alert')).toContainText(/unsupported file format/i)

    // Reject oversized file (> 20 MB)
    await fileInput.setInputFiles({
      name: 'oversized.png',
      mimeType: 'image/png',
      buffer: Buffer.alloc(20 * 1024 * 1024 + 1024, 0),
    })
    await expect(page.getByRole('alert')).toContainText(/exceeds the 20 MB maximum limit/i)

    // Accept PNG
    await fileInput.setInputFiles({
      name: 'sample-plan.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    })
    await expect(page.getByText('sample-plan.png')).toBeVisible()

    // Replace with PDF
    await fileInput.setInputFiles({
      name: 'architectural-sheet.pdf',
      mimeType: 'application/pdf',
      buffer: TINY_PDF_BUFFER,
    })
    await expect(page.getByTitle('architectural-sheet.pdf')).toBeVisible()
    await expect(page.getByLabel(/pdf preview of architectural-sheet\.pdf/i)).toBeVisible()

    // Replace with real JPG image and continue to editor
    await fileInput.setInputFiles(SAMPLE_JPG_PATH)
    await expect(page.getByText('villa-horizon.jpg')).toBeVisible()
    const previewImg = page.getByAltText(/floor plan preview: villa-horizon\.jpg/i)
    await expect(previewImg).toBeVisible()

    await page.getByLabel(/project name/i).fill('QA Sunset Villa')
    await page.getByLabel(/approximate plot area/i).fill('2600')
    await page.getByRole('button', { name: /continue to floor plan editor/i }).click()

    // 7. Floor plan editor opens correctly with preserved background image
    await expect(page).toHaveURL(/\/dashboard\/floor-plan-editor$/)
    await expect(page.getByRole('heading', { name: 'QA Sunset Villa' })).toBeVisible()
    const canvas = page.getByTestId('floor-plan-canvas')
    await expect(canvas).toBeVisible()
    await canvas.scrollIntoViewIfNeeded()
    const bgHref = await canvas.locator('image').getAttribute('href')
    expect(bgHref).toBeTruthy()

    const box = await canvas.boundingBox()
    expect(box).not.toBeNull()

    // 8. Draw Wall works (drag inside canvas)
    const wallY = box.y + 180
    const wallStartX = box.x + 180
    const wallEndX = box.x + 380
    await page.mouse.move(wallStartX, wallY)
    await page.mouse.down()
    await page.mouse.move(wallEndX, wallY, { steps: 5 })
    await page.mouse.up()

    await expect(page.locator('g[data-testid^="wall-"]')).toHaveCount(1)

    // 9. Draw Room works
    await page.getByRole('button', { name: /draw room/i }).click()
    await canvas.scrollIntoViewIfNeeded()
    const roomBox = await canvas.boundingBox()
    await page.mouse.move(roomBox.x + 180, roomBox.y + 240)
    await page.mouse.down()
    await page.mouse.move(roomBox.x + 380, roomBox.y + 380, { steps: 5 })
    await page.mouse.up()

    await expect(page.locator('g[data-testid^="room-"]')).toHaveCount(1)

    // 10. Door and Window tools work
    await page.getByRole('button', { name: /^door$/i }).click()
    await page.mouse.click(roomBox.x + 240, roomBox.y + 180)
    await expect(page.getByText(/selected door/i)).toBeVisible()

    await page.getByRole('button', { name: /^window$/i }).click()
    await page.mouse.click(roomBox.x + 320, roomBox.y + 180)
    await expect(page.getByText(/selected window/i)).toBeVisible()
    await expect(page.locator('[data-testid^="opening-"]')).toHaveCount(2)

    // 11. Eraser works (click the window opening to delete it)
    await page.getByRole('button', { name: /eraser/i }).click()
    const openings = page.locator('[data-testid^="opening-"]')
    await openings.last().dispatchEvent('mousedown', { button: 0 })
    await expect(openings).toHaveCount(1)

    // 12. Undo and Redo work
    await page.getByRole('button', { name: /^undo$/i }).click()
    await expect(openings).toHaveCount(2)
    await page.getByRole('button', { name: /^redo$/i }).click()
    await expect(openings).toHaveCount(1)

    // 13. Scale calibration works
    await page.getByRole('button', { name: /calibrate scale/i }).click()
    await canvas.scrollIntoViewIfNeeded()
    const calBox = await canvas.boundingBox()
    await page.mouse.click(calBox.x + 180, calBox.y + 120)
    await page.mouse.click(calBox.x + 380, calBox.y + 120)
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByLabel(/actual real-world distance/i).fill('10')
    await page.locator('#calibration-unit').selectOption('Metres')
    await page.getByRole('button', { name: /apply scale/i }).click()
    await expect(page.getByText('Calibrated', { exact: true })).toBeVisible()

    // 14. Room dimensions and area calculations update correctly
    await page.locator('g[data-testid^="room-"]').first().dispatchEvent('mousedown', { button: 0 })
    await page.getByLabel(/room name/i).fill('Great Hall')
    await page.getByLabel(/length \(m\)/i).fill('8')
    await page.getByLabel(/width \(m\)/i).fill('5')
    await expect(page.getByText('40.0 sq m').first()).toBeVisible()

    // 15. Save and restore functionality works
    await page.getByRole('button', { name: /save floor plan/i }).click()
    await expect(page.getByText(/saved locally/i)).toBeVisible()

    await page.reload()
    await expect(page.getByRole('heading', { name: 'QA Sunset Villa' })).toBeVisible()
    await expect(page.locator('g[data-testid^="wall-"]')).toHaveCount(1)
    await expect(page.locator('g[data-testid^="room-"]')).toHaveCount(1)
    await expect(page.locator('[data-testid^="opening-"]')).toHaveCount(1)
    await expect(page.getByText('Great Hall')).toBeVisible()
    await expect(page.getByText('Calibrated', { exact: true })).toBeVisible()

    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
  })

  test('runs live OpenCV AI analysis on a real architectural floor plan and renders annotated debug output', async ({
    page,
  }) => {
    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('requestfailed', (req) => {
      if (!req.url().startsWith('chrome-extension://')) {
        networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'failed'}`)
      }
    })
    page.on('response', (res) => {
      if (res.status() >= 400) networkErrors.push(`${res.status()} ${res.url()}`)
    })

    await registerAndSignInViaUi(page, 'e2e2', 'CAD Studio')
    await page.goto('/dashboard/upload-floor-plan')
    await page.getByLabel('Choose floor plan file').setInputFiles(REAL_PLAN_PATH)
    await page.getByLabel(/project name/i).fill('CAD Blueprint Analysis')
    await page.getByLabel(/approximate plot area/i).fill('2200')
    await page.getByRole('button', { name: /continue to floor plan editor/i }).click()

    await expect(page).toHaveURL(/\/dashboard\/floor-plan-editor$/)
    const analyzeBtn = page.getByRole('button', { name: /analyze floor plan/i })
    await expect(analyzeBtn).toBeEnabled()
    await analyzeBtn.click()

    await expect(page.getByText(/analysis complete/i)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Detection Warnings')).toBeVisible()

    const annotatedImg = page.getByAltText('Annotated floor plan analysis output')
    await expect(annotatedImg).toBeVisible()
    await expect
      .poll(() => annotatedImg.evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true)

    // Verify Re-analyze button works
    const reanalyzeBtn = page.getByRole('button', { name: /re-analyze/i })
    await expect(reanalyzeBtn).toBeVisible()
    await reanalyzeBtn.click()
    await expect(page.getByText(/analysis complete/i)).toBeVisible({ timeout: 15_000 })

    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
  })

  test('loads real generated GLB in Three.js 3D viewer, exercises camera/grid/label/roof controls, and handles error states', async ({
    page,
    request,
  }) => {
    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('requestfailed', (req) => {
      if (!req.url().startsWith('chrome-extension://')) {
        networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'failed'}`)
      }
    })
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('nonexistent-model-404')) {
        networkErrors.push(`${res.status()} ${res.url()}`)
      }
    })

    // Authenticate as fresh user first
    await registerAndSignInViaUi(page, 'e2e3', 'Viewer Studio')

    // Generate a real 2-bedroom GLB model via the authenticated browser context API
    const ppu = 40
    const csrfCookie = (await page.context().cookies()).find((c) => c.name === 'hv_csrf_token')
    const genRes = await page.request.post('/api/models/generate', {
      headers: { 'X-CSRF-Token': csrfCookie?.value || '' },
      data: {
        project_name: 'E2E Three.js Two-Bedroom House',
        calibration: { unit: 'Metres', pixelsPerUnit: ppu },
        walls: [
          { id: 'w-n', x1: 0, y1: 0, x2: 10 * ppu, y2: 0, thickness: 0.25 },
          { id: 'w-e', x1: 10 * ppu, y1: 0, x2: 10 * ppu, y2: 8 * ppu, thickness: 0.25 },
          { id: 'w-s', x1: 10 * ppu, y1: 8 * ppu, x2: 0, y2: 8 * ppu, thickness: 0.25 },
          { id: 'w-w', x1: 0, y1: 8 * ppu, x2: 0, y2: 0, thickness: 0.25 },
          { id: 'w-mid', x1: 5 * ppu, y1: 0, x2: 5 * ppu, y2: 8 * ppu, thickness: 0.15 },
        ],
        rooms: [
          {
            id: 'r-1',
            name: 'Living Room',
            type: 'Living Room',
            x: 0,
            y: 0,
            width: 5 * ppu,
            height: 8 * ppu,
          },
          {
            id: 'r-2',
            name: 'Bedroom Suite',
            type: 'Bedroom',
            x: 5 * ppu,
            y: 0,
            width: 5 * ppu,
            height: 8 * ppu,
          },
        ],
        openings: [
          { id: 'd-1', type: 'door', wallId: 'w-n', t: 0.25, widthPx: 1.0 * ppu },
          { id: 'win-1', type: 'window', wallId: 'w-e', t: 0.5, widthPx: 1.5 * ppu },
        ],
      },
    })
    expect(genRes.ok()).toBe(true)
    const modelData = await genRes.json()
    const modelId = modelData.model_id

    // Open 3D Workspace directly for the generated model
    await page.goto(`/dashboard/workspace-3d?modelId=${modelId}`)
    await expect(page.getByRole('heading', { name: 'E2E Three.js Two-Bedroom House' })).toBeVisible()
    await expect(page.getByText('Single-Story Parametric 3D')).toBeVisible()

    // Wait for WebGL canvas inside Three.js viewport
    const viewport = page.getByTestId('house-3d-viewport')
    const glCanvas = viewport.locator('canvas')
    await expect(glCanvas).toBeVisible({ timeout: 15_000 })

    await expect
      .poll(async () => {
        return glCanvas.evaluate((c) => {
          const rect = c.getBoundingClientRect()
          const gl = c.getContext('webgl2') || c.getContext('webgl')
          return rect.width > 200 && rect.height > 200 && Boolean(gl)
        })
      })
      .toBe(true)

    const canvasInfo = await glCanvas.evaluate((c) => {
      const rect = c.getBoundingClientRect()
      const gl = c.getContext('webgl2') || c.getContext('webgl')
      return { width: rect.width, height: rect.height, hasWebGL: Boolean(gl) }
    })
    expect(canvasInfo.width).toBeGreaterThan(200)
    expect(canvasInfo.height).toBeGreaterThan(200)
    expect(canvasInfo.hasWebGL).toBe(true)

    // Verify 3D Room Labels render and toggle cleanly
    await expect(viewport.getByText('Bedroom Suite')).toBeVisible()
    await page.getByRole('button', { name: /room labels/i }).click()
    await expect(viewport.getByText('Bedroom Suite')).toBeHidden()
    await page.getByRole('button', { name: /room labels/i }).click()
    await expect(viewport.getByText('Bedroom Suite')).toBeVisible()

    // Exercise OrbitControls rotate + zoom
    const box = await glCanvas.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 - 40, { steps: 5 })
    await page.mouse.up()
    await page.mouse.wheel(0, -120)

    // Exercise camera view presets, grid toggle, roof toggle, and fullscreen button
    await page.getByRole('button', { name: /top view/i }).click()
    await page.getByRole('button', { name: /front view/i }).click()
    await page.getByRole('button', { name: /side view/i }).click()
    await page.getByRole('button', { name: /reset camera/i }).click()

    const gridBtn = page.getByRole('button', { name: /^grid$/i })
    await expect(gridBtn).toHaveAttribute('aria-pressed', 'true')
    await gridBtn.click()
    await expect(gridBtn).toHaveAttribute('aria-pressed', 'false')

    const roofBtn = page.getByRole('button', { name: /^roof$/i })
    await expect(roofBtn).toHaveAttribute('aria-pressed', 'true')
    await roofBtn.click()
    await expect(roofBtn).toHaveAttribute('aria-pressed', 'false')

    await expect(page.getByRole('button', { name: /fullscreen/i })).toBeEnabled()

    // Verify Download GLB link and model selector work
    await expect(page.getByRole('link', { name: /download glb/i })).toHaveAttribute(
      'href',
      new RegExp(`/api/models/${modelId}/download$`),
    )
    await expect(page.getByLabel('Select 3D model')).toHaveValue(modelId)

    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])

    // Verify clean error state when requesting a missing model ID (expected 404)
    await page.goto('/dashboard/workspace-3d?modelId=nonexistent-model-404')
    await expect(page.getByRole('alert')).toContainText(/not found/i)
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
  })

  test('Step 8: customizes materials, room colors, lighting, roof, furniture, saves, exports and reloads customized GLB', async ({
    page,
    request,
  }) => {
    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('requestfailed', (req) => {
      if (!req.url().startsWith('chrome-extension://')) {
        networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'failed'}`)
      }
    })
    page.on('response', (res) => {
      if (res.status() >= 400) networkErrors.push(`${res.status()} ${res.url()}`)
    })

    await registerAndSignInViaUi(page, 'e2e4', 'Custom Studio')
    const ppu = 40
    const csrfCookie = (await page.context().cookies()).find((c) => c.name === 'hv_csrf_token')
    const genRes = await page.request.post('/api/models/generate', {
      headers: { 'X-CSRF-Token': csrfCookie?.value || '' },
      data: {
        project_name: 'Step 8 Custom Residence',
        calibration: { unit: 'Metres', pixelsPerUnit: ppu },
        walls: [
          { id: 'w-n', x1: 0, y1: 0, x2: 10 * ppu, y2: 0, thickness: 0.25 },
          { id: 'w-e', x1: 10 * ppu, y1: 0, x2: 10 * ppu, y2: 8 * ppu, thickness: 0.25 },
          { id: 'w-s', x1: 10 * ppu, y1: 8 * ppu, x2: 0, y2: 8 * ppu, thickness: 0.25 },
          { id: 'w-w', x1: 0, y1: 8 * ppu, x2: 0, y2: 0, thickness: 0.25 },
          { id: 'w-mid', x1: 5 * ppu, y1: 0, x2: 5 * ppu, y2: 8 * ppu, thickness: 0.15 },
        ],
        rooms: [
          {
            id: 'r-living',
            name: 'Living Room',
            type: 'Living Room',
            x: 0,
            y: 0,
            width: 5 * ppu,
            height: 8 * ppu,
          },
          {
            id: 'r-bed',
            name: 'Primary Bedroom',
            type: 'Bedroom',
            x: 5 * ppu,
            y: 0,
            width: 5 * ppu,
            height: 8 * ppu,
          },
        ],
        openings: [
          { id: 'd-1', type: 'door', wallId: 'w-n', t: 0.25, widthPx: 1.0 * ppu },
          { id: 'win-1', type: 'window', wallId: 'w-e', t: 0.5, widthPx: 1.5 * ppu },
        ],
      },
    })
    expect(genRes.ok()).toBe(true)
    const { model_id: modelId } = await genRes.json()

    await page.goto(`/dashboard/workspace-3d?modelId=${modelId}`)
    const viewport = page.getByTestId('house-3d-viewport')
    await expect(viewport.locator('canvas')).toBeVisible({ timeout: 15_000 })

    // 1. Customize global wall material & color, plus individual room floor
    await page.getByRole('button', { name: 'Concrete' }).click()
    await page.getByLabel('Surface color picker').fill('#cbd5e1')
    await page.getByLabel('Target surface or room').selectOption('room:r-bed')
    await page.getByRole('button', { name: 'Marble' }).click()
    await page.getByLabel('Surface color picker').fill('#e2e8f0')

    // 2. Roof & Lighting customization
    await page.getByRole('tab', { name: /roof\/light/i }).click()
    await page.getByLabel(/roof style/i).selectOption('hip')
    await page.getByLabel(/roof material/i).selectOption('terracotta')
    await page.getByLabel('Roof color picker').fill('#9a3412')
    await page.getByRole('button', { name: 'Evening' }).first().click()

    // 3. Furniture placement, rotation, boundary validation, and removal check
    await page.getByRole('tab', { name: /furniture/i }).click()
    await page.getByRole('button', { name: /add furniture/i }).click()
    await expect(page.getByText(/placed furniture \(1\)/i)).toBeVisible()
    await page.getByRole('button', { name: /\+90°/i }).click()
    await expect(page.getByText('90°', { exact: true })).toBeVisible()

    // Attempt invalid out-of-bounds X position -> blocked cleanly with error alert
    await page.getByLabel(/X \(m\)/i).fill('25')
    await expect(page.getByRole('alert')).toContainText(/outside room floor boundaries/i)

    // 4. Save customization, reload page, and verify persistence
    await page.getByRole('button', { name: /save look/i }).click()
    await expect(page.getByText(/customization saved to backend/i)).toBeVisible()

    await page.reload()
    await expect(viewport.locator('canvas')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('tab', { name: /roof\/light/i }).click()
    await expect(page.getByLabel(/roof style/i)).toHaveValue('hip')
    await page.getByRole('tab', { name: /furniture/i }).click()
    await expect(page.getByText(/placed furniture \(1\)/i)).toBeVisible()

    // 5. Export customized GLB and reload exported GLB inside Three.js viewer
    await page.getByRole('button', { name: /export glb/i }).click()
    await expect(page.getByText(/exported customized glb/i)).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: /reload exported glb/i }).click()
    await expect(viewport.getByText(/viewing exported customized glb/i)).toBeVisible({
      timeout: 15_000,
    })

    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
  })

  test('verifies Step 9 AI Architectural Analysis, Interior preview & approval, Chat, and PDF Report download', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000)

    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('requestfailed', (req) => {
      if (!req.url().startsWith('chrome-extension://')) {
        networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'failed'}`)
      }
    })
    page.on('response', (res) => {
      if (res.status() >= 400) networkErrors.push(`${res.status()} ${res.url()}`)
    })

    await registerAndSignInViaUi(page, 'e2e5', 'AI Studio')
    const ppu = 40
    const csrfCookie = (await page.context().cookies()).find((c) => c.name === 'hv_csrf_token')
    const genRes = await page.request.post('/api/models/generate', {
      headers: { 'X-CSRF-Token': csrfCookie?.value || '' },
      data: {
        project_name: 'Step 9 AI E2E Pavilion',
        calibration: { unit: 'Metres', pixels_per_unit: ppu },
        walls: [
          { id: 'w-n', x1: 0, y1: 0, x2: 10 * ppu, y2: 0, thickness: 0.25 },
          { id: 'w-e', x1: 10 * ppu, y1: 0, x2: 10 * ppu, y2: 6 * ppu, thickness: 0.25 },
          { id: 'w-s', x1: 10 * ppu, y1: 6 * ppu, x2: 0, y2: 6 * ppu, thickness: 0.25 },
          { id: 'w-w', x1: 0, y1: 6 * ppu, x2: 0, y2: 0, thickness: 0.25 },
          { id: 'w-div', x1: 5 * ppu, y1: 0, x2: 5 * ppu, y2: 6 * ppu, thickness: 0.15 },
        ],
        rooms: [
          {
            id: 'r-living',
            name: 'Living Room',
            type: 'Living Room',
            x: 0,
            y: 0,
            width: 5 * ppu,
            height: 6 * ppu,
          },
          {
            id: 'r-bed',
            name: 'Bedroom 1',
            type: 'Bedroom',
            x: 5 * ppu,
            y: 0,
            width: 5 * ppu,
            height: 6 * ppu,
          },
        ],
        openings: [
          { id: 'd-1', type: 'door', wallId: 'w-div', t: 0.5, widthPx: 0.9 * ppu },
          { id: 'win-1', type: 'window', wallId: 'w-n', t: 0.25, widthPx: 1.5 * ppu },
        ],
        options: { roof_style: 'gable', include_roof: true, include_ceiling: true },
      },
    })
    expect(genRes.ok()).toBeTruthy()
    const model = await genRes.json()

    await page.goto(`/dashboard/workspace-3d?modelId=${model.model_id}`)
    const viewport = page.getByTestId('house-3d-viewport')
    await expect(viewport.locator('canvas')).toBeVisible({ timeout: 20_000 })

    // 1. Insights & Architectural Analysis + Visualization preview/reject
    await page.getByRole('tab', { name: /insights/i }).click()
    await page.getByRole('button', { name: /analyze floor plan & 3d layout/i }).click()
    await expect(page.getByText(/verified model geometry/i)).toBeVisible({ timeout: 45_000 })
    await expect(page.getByText(/60\.0 m² total across 2 rooms/i)).toBeVisible()

    // 2. Interior Design -> Preview -> Approve & Apply -> persists across reload
    await page.getByRole('tab', { name: /design/i }).click()
    await page.getByRole('button', { name: 'Scandinavian' }).click()
    await page.getByRole('button', { name: /generate scandinavian concept/i }).click()
    await expect(page.getByText(/previewing: scandinavian interior preview/i)).toBeVisible({
      timeout: 45_000,
    })
    await page.getByRole('button', { name: /approve & apply/i }).first().click()
    await expect(page.getByText(/ai design proposal approved and saved/i)).toBeVisible({
      timeout: 15_000,
    })

    // 3. AI Chat -> send message -> persists in SQLite
    await page.getByRole('tab', { name: /ai chat/i }).click()
    await page
      .getByLabel(/ask ai architectural assistant/i)
      .fill('Briefly summarize the room sizes')
    await page.getByRole('button', { name: /send/i }).click()
    await expect(page.getByText('Briefly summarize the room sizes')).toBeVisible()
    await expect(page.getByText('HOMEVISION AI').last()).toBeVisible({ timeout: 45_000 })

    // 4. Report Generator -> generate & download PDF
    await page.getByRole('tab', { name: /report/i }).click()
    await page.getByRole('button', { name: /generate architectural report/i }).click()
    await expect(page.getByText(/60\.0 m²/i)).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText(/non-certified conceptual estimate/i)).toBeVisible()

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: /download pdf/i }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toContain('-report.pdf')

    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
  })

  test('Step 10: enforces authentication, session restoration, project lifecycle, logout, and multi-user isolation', async ({
    page,
  }) => {
    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/api/projects/')) {
        networkErrors.push(`${res.status()} ${res.url()}`)
      }
    })

    // 1. Unauthenticated protected route redirects cleanly to /login
    await page.goto('/dashboard/projects')
    await expect(page).toHaveURL(/\/login$/)

    // 2. User A registers, creates a project, renames, duplicates, opens, reloads (session restore), signs out
    const userA = await registerAndSignInViaUi(page, 'alice', 'Alice Studio')
    await page.getByLabel('New project name').fill('Alice Sky Villa')
    await page.getByRole('button', { name: /create project/i }).click()
    await expect(page.getByText('Alice Sky Villa')).toBeVisible()

    await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: 'My Projects' }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects$/)
    await expect(page.getByText('Alice Sky Villa')).toBeVisible()

    await page.getByRole('button', { name: /rename alice sky villa/i }).click()
    await page.getByRole('textbox', { name: /rename alice sky villa/i }).fill('Alice Sky Villa v2')
    await page.getByRole('button', { name: /save project name/i }).click()
    await expect(page.getByText('Alice Sky Villa v2')).toBeVisible()

    await page.getByRole('button', { name: /duplicate alice sky villa v2/i }).click()
    await expect(page.getByText('Alice Sky Villa v2 (Copy)')).toBeVisible()

    await page.getByRole('link', { name: /open project/i }).first().click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/proj-/)
    const aliceProjUrl = page.url()

    // Hard reload restores authenticated session
    await page.reload()
    await expect(page.getByRole('heading', { name: /alice sky villa v2/i })).toBeVisible()

    // Sign out clears session & redirects to /login
    await page.getByRole('button', { name: /sign out/i }).click()
    await expect(page).toHaveURL(/\/login$/)

    // Assert zero unexpected console/network errors across normal flows BEFORE intentional negative security tests
    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])

    // Invalid login shows clear error alert (expected HTTP 401)
    await page.getByLabel(/email address/i).fill(userA.email)
    await page.getByLabel(/^password$/i).fill('WrongPassword!999')
    await page.getByRole('button', { name: /sign in/i }).click()
    await expect(page.getByRole('alert')).toContainText(/invalid email or password/i)

    // 3. Register User B -> User A's projects are completely invisible & inaccessible (expected HTTP 404)!
    await registerAndSignInViaUi(page, 'bob', 'Bob Studio')
    await expect(page.getByText('Alice Sky Villa v2')).toHaveCount(0)
    await page.goto(aliceProjUrl)
    await expect(page.getByRole('alert')).toContainText(/not found|access/i)

    expect(pageErrors).toEqual([])
  })

  test('Step 11: uploads architectural floor plan, runs OCR recognition, corrects room label, applies to 2D editor & generates 3D GLB', async ({
    page,
  }) => {
    test.setTimeout(120_000)

    const consoleErrors = []
    const pageErrors = []
    const networkErrors = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('requestfailed', (req) => {
      if (!req.url().startsWith('chrome-extension://')) {
        networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'failed'}`)
      }
    })
    page.on('response', (res) => {
      if (res.status() >= 400) networkErrors.push(`${res.status()} ${res.url()}`)
    })

    await registerAndSignInViaUi(page, 'e2e11', 'OCR Architect')

    // 1. Upload real architectural drawing and go to 2D Editor
    await page.goto('/dashboard/upload-floor-plan')
    await page.getByLabel('Choose floor plan file').setInputFiles(REAL_PLAN_PATH)
    await page.getByLabel(/project name/i).fill('Step 11 OCR Residence')
    await page.getByLabel(/approximate plot area/i).fill('1850')
    await page.getByRole('button', { name: /continue to floor plan editor/i }).click()
    await expect(page).toHaveURL(/\/dashboard\/floor-plan-editor$/)

    // 2. Run OCR Recognition
    const runOcrBtn = page.getByRole('button', { name: /run ocr recognition/i })
    await expect(runOcrBtn).toBeEnabled()
    await runOcrBtn.click()

    await expect(page.getByText(/rooms approved/i)).toBeVisible({ timeout: 45_000 })
    await expect(page.getByRole('img', { name: /ocr bounding boxes overlay/i })).toBeVisible()

    // 3. Review & correct first detected room (if present), approve, and apply to 2D Editor
    const firstRoomInput = page.locator('input[aria-label^="Room label "]').first()
    if ((await firstRoomInput.count()) > 0) {
      await firstRoomInput.fill('Reviewed Living Suite')
      await page.locator('button[aria-label^="Approve room "]').first().click()
    }
    await page.getByRole('button', { name: /apply approved to 2d editor/i }).click()
    await expect(page.getByText(/imported \d+ approved room/i)).toBeVisible()

    // Verify Undo & Redo preserve OCR integration cleanly
    await page.getByRole('button', { name: /^undo$/i }).click()
    await page.getByRole('button', { name: /^redo$/i }).click()

    // 4. Verify save works cleanly & advance to 3D Workspace to generate real 3D GLB model
    await page.getByRole('button', { name: /save floor plan/i }).click()
    await expect(page.getByText(/saved locally/i)).toBeVisible()

    // Ensure at least one clean room exists on canvas if OCR returned 0 enclosed polygons
    if ((await page.locator('g[data-testid^="room-"]').count()) === 0) {
      await page.getByRole('button', { name: /draw room/i }).click()
      const canvas = page.getByTestId('floor-plan-canvas')
      const box = await canvas.boundingBox()
      await page.mouse.move(box.x + 150, box.y + 150)
      await page.mouse.down()
      await page.mouse.move(box.x + 350, box.y + 350, { steps: 4 })
      await page.mouse.up()
    }

    await page.getByRole('button', { name: /continue to 3d generation/i }).click()
    await expect(page).toHaveURL(/\/dashboard\/workspace-3d$/)
    await page.getByRole('button', { name: /generate 3d model/i }).click()

    const viewport = page.getByTestId('house-3d-viewport')
    await expect(viewport.locator('canvas')).toBeVisible({ timeout: 25_000 })

    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
  })
})
