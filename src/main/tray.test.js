import { describe, it, expect, beforeEach, vi } from 'vitest'

describe('tray.js', () => {
  // Reset modules before each test to clear the singleton tray state
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
  })

  describe('createTray', () => {
    it('returns null and does not throw when Tray constructor fails', async () => {
      // Mock electron with a failing Tray constructor
      const mockError = new Error('Tray unavailable on this platform')
      const mockTray = vi.fn()
      mockTray.mockImplementation(() => {
        throw mockError
      })

      vi.doMock('electron', () => ({
        app: {},
        Tray: mockTray,
        Menu: { buildFromTemplate: vi.fn() },
        nativeImage: {
          createFromPath: vi.fn(() => ({ isEmpty: () => false })),
          createEmpty: vi.fn(() => ({}))
        }
      }))

      // Spy on console.error to verify logging
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const { createTray } = await import('./tray.js')

      const result = createTray({
        onOpen: vi.fn(),
        onSyncNow: vi.fn()
      })

      expect(result).toBeNull()
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('[kerminal] tray unavailable:'),
        mockError
      )

      consoleErrorSpy.mockRestore()
    })

    it('returns tray instance when Tray constructor succeeds', async () => {
      const mockTray = {
        setToolTip: vi.fn(),
        setContextMenu: vi.fn(),
        on: vi.fn()
      }
      const TrayConstructor = vi.fn(() => mockTray)
      const mockMenuBuildFromTemplate = vi.fn(() => ({}))
      const mockOnOpen = vi.fn()
      const mockOnSyncNow = vi.fn()

      vi.doMock('electron', () => ({
        app: { isQuitting: false, quit: vi.fn() },
        Tray: TrayConstructor,
        Menu: { buildFromTemplate: mockMenuBuildFromTemplate },
        nativeImage: {
          createFromPath: vi.fn(() => ({ isEmpty: () => false })),
          createEmpty: vi.fn(() => ({}))
        }
      }))

      const { createTray } = await import('./tray.js')

      const result = createTray({
        onOpen: mockOnOpen,
        onSyncNow: mockOnSyncNow
      })

      // Verify return value is the tray instance
      expect(result).toBe(mockTray)

      // Verify tray methods were called
      expect(mockTray.setToolTip).toHaveBeenCalledWith('Kerminal')
      expect(mockTray.setContextMenu).toHaveBeenCalledWith({})
      expect(mockMenuBuildFromTemplate).toHaveBeenCalled()

      // Verify context menu template includes expected items
      const menuTemplate = mockMenuBuildFromTemplate.mock.calls[0][0]
      expect(menuTemplate).toHaveLength(4) // Open, Sync, separator, Quit
      expect(menuTemplate[0].label).toBe('Open Kerminal')
      expect(menuTemplate[0].click).toBe(mockOnOpen)
      expect(menuTemplate[1].label).toBe('Sync now')
      expect(menuTemplate[1].click).toBe(mockOnSyncNow)

      // Verify click handler was wired
      expect(mockTray.on).toHaveBeenCalledWith('click', mockOnOpen)
    })

    it('returns cached tray on second call without recreating', async () => {
      const mockTray = {
        setToolTip: vi.fn(),
        setContextMenu: vi.fn(),
        on: vi.fn()
      }
      const TrayConstructor = vi.fn(() => mockTray)
      const mockMenuBuildFromTemplate = vi.fn(() => ({}))

      vi.doMock('electron', () => ({
        app: {},
        Tray: TrayConstructor,
        Menu: { buildFromTemplate: mockMenuBuildFromTemplate },
        nativeImage: {
          createFromPath: vi.fn(() => ({ isEmpty: () => false })),
          createEmpty: vi.fn(() => ({}))
        }
      }))

      const { createTray } = await import('./tray.js')
      const mockOnOpen = vi.fn()
      const mockOnSyncNow = vi.fn()

      // First call
      const result1 = createTray({
        onOpen: mockOnOpen,
        onSyncNow: mockOnSyncNow
      })

      // Second call with different handlers
      const mockOnOpenSecond = vi.fn()
      const result2 = createTray({
        onOpen: mockOnOpenSecond,
        onSyncNow: mockOnSyncNow
      })

      // Verify same instance is returned
      expect(result1).toBe(result2)
      // Verify Tray constructor was called only once
      expect(TrayConstructor).toHaveBeenCalledTimes(1)
    })
  })
})
