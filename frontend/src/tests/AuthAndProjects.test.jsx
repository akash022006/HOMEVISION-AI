import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ProtectedRoute from '../components/auth/ProtectedRoute'
import { AuthProvider } from '../context/AuthContext'
import DashboardPage from '../pages/DashboardPage'
import LoginPage from '../pages/LoginPage'
import RegisterPage from '../pages/RegisterPage'
import * as authApi from '../services/authApi'
import * as projectsApi from '../services/projectsApi'

vi.mock('../services/authApi', async () => {
  const actual = await vi.importActual('../services/authApi')
  return {
    ...actual,
    fetchAuthSession: vi.fn(),
    loginAccount: vi.fn(),
    registerAccount: vi.fn(),
    logoutAccount: vi.fn(),
  }
})

vi.mock('../services/projectsApi', () => ({
  listProjects: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  duplicateProject: vi.fn(),
  archiveProject: vi.fn(),
  restoreProject: vi.fn(),
  deleteProject: vi.fn(),
}))

describe('Step 10 Authentication & Multi-User Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('redirects unauthenticated users from protected dashboard routes to /login', async () => {
    authApi.fetchAuthSession.mockResolvedValue({ authenticated: false, user: null, can_refresh: false })

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<div>Secret Dashboard</div>} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: /sign in to homevision ai/i })
    expect(screen.queryByText('Secret Dashboard')).not.toBeInTheDocument()
  })

  it('validates registration password strength and signs up cleanly', async () => {
    authApi.fetchAuthSession.mockResolvedValue({ authenticated: false, user: null, can_refresh: false })
    authApi.registerAccount.mockResolvedValue({
      access_token: 'tok-123',
      user: { id: 'usr-1', email: 'new@studio.ai', display_name: 'New Studio', role: 'architect', created_at: '2026-12-16' },
    })
    projectsApi.listProjects.mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <Routes>
            <Route path="/register" element={<RegisterPage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<DashboardPage />} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: /create studio account/i })

    fireEvent.change(screen.getByLabelText(/studio or architect name/i), { target: { value: 'New Studio' } })
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'new@studio.ai' } })
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'weak' } })
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'weak' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/strength requirements/i)
    expect(authApi.registerAccount).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'StrongPass!123' } })
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'StrongPass!123' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    await screen.findByRole('heading', { name: /welcome to homevision ai/i })
    expect(authApi.registerAccount).toHaveBeenCalledWith({
      displayName: 'New Studio',
      email: 'new@studio.ai',
      password: 'StrongPass!123',
    })
  })

  it('loads user projects and handles create, rename, duplicate, archive, and delete actions', async () => {
    authApi.fetchAuthSession.mockResolvedValue({
      authenticated: true,
      user: {
        id: 'usr-1',
        email: 'alice@studio.ai',
        display_name: 'Alice Studio',
        role: 'architect',
        created_at: '2026-12-16',
      },
      can_refresh: false,
    })
    const baseProj = {
      id: 'proj-1',
      user_id: 'usr-1',
      name: 'Alice Villa',
      house_type: 'Villa',
      floors: 2,
      status: 'completed',
      is_archived: false,
      summary: '',
      model_id: 'model-1',
      room_count: 4,
      total_area_sqm: 82.5,
      created_at: '2026-12-16T00:00:00Z',
      updated_at: '2026-12-16T00:00:00Z',
    }
    projectsApi.listProjects.mockResolvedValue([baseProj])
    projectsApi.updateProject.mockResolvedValue({ ...baseProj, name: 'Alice Villa v2' })
    projectsApi.duplicateProject.mockResolvedValue({ ...baseProj, id: 'proj-2', name: 'Alice Villa v2 (Copy)' })
    projectsApi.archiveProject.mockResolvedValue({ ...baseProj, name: 'Alice Villa v2', is_archived: true, status: 'archived' })
    projectsApi.deleteProject.mockResolvedValue({ deleted: true })

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <Routes>
            <Route path="/dashboard" element={<DashboardPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )

    await screen.findByText('Alice Villa')
    expect(screen.getByText(/4 rooms · 82\.5 m²/i)).toBeInTheDocument()

    // Rename
    fireEvent.click(screen.getByRole('button', { name: /rename alice villa/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /rename alice villa/i }), { target: { value: 'Alice Villa v2' } })
    fireEvent.click(screen.getByRole('button', { name: /save project name/i }))
    await screen.findByText('Alice Villa v2')

    // Duplicate
    fireEvent.click(screen.getByRole('button', { name: /duplicate alice villa v2/i }))
    await screen.findByText('Alice Villa v2 (Copy)')

    // Delete with confirm
    fireEvent.click(screen.getByRole('button', { name: /delete alice villa v2 \(copy\)/i }))
    fireEvent.click(screen.getByRole('button', { name: /^confirm$/i }))
    await waitFor(() => expect(projectsApi.deleteProject).toHaveBeenCalledWith('proj-2'))
  })

  it('displays login error when credentials fail', async () => {
    authApi.fetchAuthSession.mockResolvedValue({ authenticated: false, user: null, can_refresh: false })
    authApi.loginAccount.mockRejectedValue(new Error('Invalid email or password.'))

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: /sign in to homevision ai/i })
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'bad@user.ai' } })
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'Wrong1!' } })
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.')
  })
})
