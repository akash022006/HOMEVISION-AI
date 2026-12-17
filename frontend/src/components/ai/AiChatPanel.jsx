import { useEffect, useState } from 'react'
import { Bot, Check, Eye, Loader2, Send, Sparkles, Trash2, X } from 'lucide-react'
import { clearAiChatHistory, getAiChatHistory, sendAiChatMessage } from '../../services/aiApi'

const SUGGESTED_QUESTIONS = [
  'Evaluate room sizes and daylight balance.',
  'Suggest Scandinavian flooring and warmer evening lighting.',
  'Review circulation paths and bedroom proportions.',
  'Recommend modern concrete facade and slate roof styling.',
]

export default function AiChatPanel({
  model,
  selectedRoomId,
  onSelectRoom,
  onPreviewProposal,
  onApplyProposal,
  onRejectProposal,
  applying,
}) {
  const modelId = model?.model_id
  const rooms = model?.rooms || []
  const [messages, setMessages] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [sending, setSending] = useState(false)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [dismissedProposals, setDismissedProposals] = useState({})

  useEffect(() => {
    let active = true
    if (!modelId) {
      setMessages([])
      return
    }
    setLoadingHistory(true)
    setError('')
    getAiChatHistory(modelId)
      .then((history) => {
        if (active) setMessages(Array.isArray(history) ? history : [])
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load chat history.')
      })
      .finally(() => {
        if (active) setLoadingHistory(false)
      })
    return () => {
      active = false
    }
  }, [modelId])

  async function handleSend(promptText) {
    const trimmed = (promptText ?? input).trim()
    if (!modelId || !trimmed || sending) return
    const optimisticUserMsg = {
      id: `pending-${Date.now()}`,
      role: 'user',
      content: trimmed,
      selected_room_id: selectedRoomId || null,
      proposed_changes: null,
      referenced_rooms: [],
      created_at: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, optimisticUserMsg])
    if (!promptText) setInput('')
    setSending(true)
    setError('')
    try {
      const response = await sendAiChatMessage(modelId, {
        message: trimmed,
        selectedRoomId: selectedRoomId || null,
      })
      setMessages(Array.isArray(response.history) ? response.history : [])
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id))
      if (!promptText) setInput(trimmed)
      setError(err.message || 'AI chat request failed.')
    } finally {
      setSending(false)
    }
  }

  async function handleClear() {
    if (!modelId) return
    setError('')
    try {
      await clearAiChatHistory(modelId)
      setMessages([])
    } catch (err) {
      setError(err.message || 'Could not clear history.')
    }
  }

  if (!model) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
        Select or generate a 3D model first to start chatting with the AI Architectural Copilot.
      </div>
    )
  }

  return (
    <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-blue-600" />
          <h3 className="text-sm font-semibold text-slate-900">AI Architectural Chat</h3>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            title="Clear chat history"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </div>

      {/* Room Context Filter */}
      <div className="mt-3">
        <label htmlFor="chat-room-select" className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Referenced Room Context
        </label>
        <select
          id="chat-room-select"
          value={selectedRoomId || ''}
          onChange={(e) => onSelectRoom?.(e.target.value || '')}
          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
        >
          <option value="">Entire House ({rooms.length} rooms)</option>
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name} ({room.area_sqm.toFixed(1)} m²)
            </option>
          ))}
        </select>
      </div>

      {/* Suggested Questions */}
      <div className="mt-3">
        <p className="mb-1.5 flex items-center gap-1 text-[11px] font-medium text-slate-500">
          <Sparkles className="h-3 w-3 text-blue-500" /> Suggested prompts
        </p>
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => handleSend(q)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-left text-[11px] text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {/* Messages Feed */}
      <div className="mt-3 max-h-72 space-y-2.5 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50/70 p-2.5">
        {loadingHistory && (
          <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            Loading conversation history...
          </div>
        )}

        {!loadingHistory && messages.length === 0 && (
          <p className="py-4 text-center text-xs text-slate-500">
            Ask a question about {model.project_name} or request material/lighting changes to preview in 3D.
          </p>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user'
          const hasProposal = Boolean(msg.proposed_changes) && !dismissedProposals[msg.id]
          return (
            <div
              key={msg.id}
              className={`rounded-lg p-2.5 text-xs ${
                isUser
                  ? 'ml-6 bg-blue-600 text-white'
                  : 'mr-2 border border-slate-200 bg-white text-slate-800 shadow-xs'
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px] opacity-80">
                <span className="font-semibold uppercase">{isUser ? 'You' : 'HOMEVISION AI'}</span>
                {msg.selected_room_id && (
                  <span className="rounded bg-black/10 px-1.5 py-0.5">
                    Room: {rooms.find((r) => r.id === msg.selected_room_id)?.name || msg.selected_room_id}
                  </span>
                )}
              </div>
              <p className="whitespace-pre-line leading-relaxed">{msg.content}</p>

              {!isUser && msg.referenced_rooms?.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {msg.referenced_rooms.map((rid) => (
                    <span
                      key={rid}
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                    >
                      {rooms.find((r) => r.id === rid)?.name || rid}
                    </span>
                  ))}
                </div>
              )}

              {!isUser && hasProposal && (
                <div className="mt-2 rounded-md border border-blue-200 bg-blue-50/70 p-2">
                  <p className="text-[11px] font-semibold text-blue-900">
                    Proposed 3D Customization Ready
                  </p>
                  <p className="text-[10px] text-blue-700">
                    Preview in 3D before approving. Your saved design stays safe.
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onPreviewProposal?.(msg.proposed_changes, 'AI Chat Proposal')}
                      className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-[11px] font-medium text-blue-700 ring-1 ring-blue-300 hover:bg-blue-100"
                    >
                      <Eye className="h-3 w-3" /> Preview
                    </button>
                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => onApplyProposal?.(msg.proposed_changes)}
                      className="inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                    >
                      <Check className="h-3 w-3" /> Approve &amp; Apply
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedProposals((prev) => ({ ...prev, [msg.id]: true }))
                        onRejectProposal?.()
                      }}
                      className="inline-flex items-center gap-1 rounded bg-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-300"
                    >
                      <X className="h-3 w-3" /> Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {sending && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
            Thinking with floor-plan geometry...
          </div>
        )}
      </div>

      {error && (
        <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          handleSend()
        }}
        className="mt-3 flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about rooms, finishes, or changes..."
          aria-label="Ask AI architectural assistant"
          className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          Send
        </button>
      </form>
    </div>
  )
}
