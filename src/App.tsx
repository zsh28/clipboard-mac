import { useState, useEffect, useRef, useCallback } from 'react'
import './App.css'

interface ClipboardItem {
  id: string
  content: string
  type: 'text' | 'image' | 'html'
  timestamp: number
  preview?: string
}

declare global {
  interface Window {
    electronAPI: {
      getClipboardHistory: () => Promise<ClipboardItem[]>
      copyToClipboard: (item: ClipboardItem) => Promise<void>
      deleteClipboardItem: (id: string) => Promise<ClipboardItem[]>
      clearClipboardHistory: () => Promise<ClipboardItem[]>
      hideWindow: () => Promise<void>
      getAutoPasteSetting: () => Promise<boolean>
      setAutoPasteSetting: (enabled: boolean) => Promise<boolean>
      onClipboardUpdated: (callback: (history: ClipboardItem[]) => void) => () => void
      onPasteFeedback: (callback: (feedback: { success: boolean, message: string }) => void) => () => void
    }
  }
}

// Heuristics for richer per-item presentation. A clipboard manager is mostly
// code snippets and links, so detecting them lets us pick a fitting label and
// a monospace treatment instead of stamping "TEXT" on everything.
const URL_PATTERN = /^(https?:\/\/|www\.)\S+$/i
const CODE_HINT = /[{};=()<>]|=>|\bfunction\b|\bconst\b|\bimport\b/

function describeItem(item: ClipboardItem): { label: string; mono: boolean } {
  if (item.type === 'image') return { label: 'Image', mono: false }
  if (item.type === 'html') return { label: 'Rich text', mono: false }
  const value = (item.preview || item.content).trim()
  if (URL_PATTERN.test(value)) return { label: 'Link', mono: true }
  if (value.includes('\n') || CODE_HINT.test(value)) return { label: 'Code', mono: true }
  return { label: 'Text', mono: false }
}

function App() {
  const [clipboardHistory, setClipboardHistory] = useState<ClipboardItem[]>([])
  const [searchTerm, setSearchTerm] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [autoPasteEnabled, setAutoPasteEnabled] = useState(true)
  const [pasteMessage, setPasteMessage] = useState<{ success: boolean, message: string } | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const loadHistory = async () => {
      try {
        if (window.electronAPI) {
          const history = await window.electronAPI.getClipboardHistory()
          setClipboardHistory(history)

          const autoPaste = await window.electronAPI.getAutoPasteSetting()
          setAutoPasteEnabled(autoPaste)
        }
      } catch (error) {
        console.error('Failed to load clipboard history:', error)
      } finally {
        setIsLoading(false)
      }
    }

    loadHistory()

    if (window.electronAPI) {
      const unsubscribeClipboard = window.electronAPI.onClipboardUpdated((history: ClipboardItem[]) => {
        setClipboardHistory(history)
      })

      const unsubscribePaste = window.electronAPI.onPasteFeedback((feedback: { success: boolean, message: string }) => {
        setPasteMessage(feedback)
        setTimeout(() => setPasteMessage(null), 3000)
      })

      return () => {
        unsubscribeClipboard()
        unsubscribePaste()
      }
    }
  }, [])

  const filteredHistory = clipboardHistory.filter(item => {
    if (item.type === 'image') {
      return searchTerm === '' || 'image'.includes(searchTerm.toLowerCase())
    }
    return item.content.toLowerCase().includes(searchTerm.toLowerCase())
  })

  // Keep the selection in range as the list changes (search, deletion, updates).
  useEffect(() => {
    setSelectedIndex(prev => Math.min(prev, Math.max(0, filteredHistory.length - 1)))
  }, [filteredHistory.length])

  const handleCopyItem = async (item: ClipboardItem) => {
    try {
      if (window.electronAPI) {
        await window.electronAPI.copyToClipboard(item)
        // Don't call hideWindow here - the main process handles it
      }
    } catch (error) {
      console.error('Failed to copy item:', error)
    }
  }

  const handleDeleteItem = async (id: string) => {
    try {
      if (window.electronAPI) {
        const updatedHistory = await window.electronAPI.deleteClipboardItem(id)
        setClipboardHistory(updatedHistory)
      }
    } catch (error) {
      console.error('Failed to delete item:', error)
    }
  }

  const handleClearHistory = async () => {
    try {
      if (window.electronAPI) {
        const clearedHistory = await window.electronAPI.clearClipboardHistory()
        setClipboardHistory(clearedHistory)
      }
    } catch (error) {
      console.error('Failed to clear history:', error)
    } finally {
      setConfirmingClear(false)
    }
  }

  const formatTimestamp = (timestamp: number) => {
    const date = new Date(timestamp)
    const now = new Date()
    const diffInMinutes = Math.floor((now.getTime() - date.getTime()) / (1000 * 60))

    if (diffInMinutes < 1) return 'Just now'
    if (diffInMinutes < 60) return `${diffInMinutes}m ago`
    if (diffInMinutes < 1440) return `${Math.floor(diffInMinutes / 60)}h ago`
    return date.toLocaleDateString()
  }

  const handleToggleAutoPaste = async () => {
    try {
      if (window.electronAPI) {
        const newSetting = await window.electronAPI.setAutoPasteSetting(!autoPasteEnabled)
        setAutoPasteEnabled(newSetting)
      }
    } catch (error) {
      console.error('Failed to toggle auto-paste:', error)
    }
  }

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (confirmingClear) {
        setConfirmingClear(false)
        return
      }
      if (searchTerm) {
        setSearchTerm('')
        return
      }
      window.electronAPI?.hideWindow()
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIndex(prev => Math.min(prev + 1, filteredHistory.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIndex(prev => Math.max(prev - 1, 0))
    } else if (e.key === 'Enter') {
      const item = filteredHistory[selectedIndex]
      if (item) {
        e.preventDefault()
        handleCopyItem(item)
      }
    }
  }, [confirmingClear, searchTerm, filteredHistory, selectedIndex])

  // Keep the keyboard-selected row scrolled into view.
  useEffect(() => {
    const node = listRef.current?.querySelector('.clipboard-item.selected')
    node?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  if (isLoading) {
    return (
      <div className="app loading">
        <div className="loading-spinner">Loading…</div>
      </div>
    )
  }

  return (
    <div className="app" onKeyDown={handleKeyDown} tabIndex={0}>
      <div className="header">
        <div className="header-top">
          <h1 className="title">Clipboard</h1>
          <span className="item-count">
            {clipboardHistory.length} {clipboardHistory.length === 1 ? 'item' : 'items'}
          </span>
          <div className="header-actions">
            <label className="auto-paste-toggle" title="Paste into the previous app after copying">
              <input
                type="checkbox"
                checked={autoPasteEnabled}
                onChange={handleToggleAutoPaste}
              />
              Auto-paste
            </label>
            {confirmingClear ? (
              <div className="clear-confirm">
                <span>Clear all?</span>
                <button onClick={handleClearHistory} className="clear-button danger">Yes</button>
                <button onClick={() => setConfirmingClear(false)} className="clear-button">No</button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmingClear(true)}
                className="clear-button"
                disabled={clipboardHistory.length === 0}
              >
                Clear All
              </button>
            )}
          </div>
        </div>
        <div className="search-container">
          <svg className="search-icon" viewBox="0 0 16 16" aria-hidden="true">
            <path
              fill="currentColor"
              d="M11.74 10.34A6 6 0 1 0 10.34 11.74l3.2 3.2a1 1 0 0 0 1.42-1.42l-3.2-3.2ZM3 6.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0Z"
            />
          </svg>
          <input
            type="text"
            placeholder="Search clipboard history…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="search-input"
            autoFocus
          />
        </div>
      </div>

      {pasteMessage && (
        <div className={`paste-feedback ${pasteMessage.success ? 'success' : 'error'}`}>
          {pasteMessage.message}
        </div>
      )}

      <div className="clipboard-list" ref={listRef}>
        {filteredHistory.length === 0 ? (
          <div className="empty-state">
            <svg className="empty-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M9 2a2 2 0 0 0-2 2H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-1a2 2 0 0 0-2-2H9Zm0 2h6v2H9V4Z"
              />
            </svg>
            <p className="empty-title">
              {searchTerm ? 'No matching items' : 'Nothing copied yet'}
            </p>
            <p className="empty-hint">
              {searchTerm
                ? 'Try a different search term.'
                : 'Anything you copy will appear here.'}
            </p>
          </div>
        ) : (
          filteredHistory.map((item, index) => {
            const { label, mono } = describeItem(item)
            return (
              <div
                key={item.id}
                className={`clipboard-item${index === selectedIndex ? ' selected' : ''}`}
                onClick={() => handleCopyItem(item)}
                onMouseEnter={() => setSelectedIndex(index)}
              >
                <div className="item-content">
                  <div className={`item-preview${mono ? ' mono' : ''}`}>
                    {item.type === 'image' ? (
                      <div className="image-preview">
                        <img
                          src={item.content}
                          alt="Clipboard image"
                          className="clipboard-image"
                          onError={() => console.log('Image failed to load')}
                        />
                      </div>
                    ) : (
                      item.preview || item.content
                    )}
                  </div>
                  <div className="item-meta">
                    <span className={`item-type type-${item.type}`}>{label}</span>
                    <span className="item-timestamp">
                      {formatTimestamp(item.timestamp)}
                    </span>
                  </div>
                </div>
                <button
                  className="delete-button"
                  aria-label="Delete item"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleDeleteItem(item.id)
                  }}
                >
                  ✕
                </button>
              </div>
            )
          })
        )}
      </div>

      <div className="footer">
        <div className="shortcut-hint">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> paste</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
      </div>
    </div>
  )
}

export default App
