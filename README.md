# HOUSEAI Coding Agent

A lightweight, workspace-scoped coding agent powered by the Google Gemini API (`google-genai`).

## Setup

1. Ensure your API key is configured in `.env` (already set up locally, never commit `.env`):
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```
2. Install dependencies into `.venv` (already installed):
   ```powershell
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```

## Usage

Interactive mode:
```powershell
.\.venv\Scripts\python.exe main.py
```

One-shot mode:
```powershell
.\.venv\Scripts\python.exe main.py -p "Inspect this repository and summarize its structure."
```

Options:
- `-w, --workspace`: Target project directory (defaults to `.`)
- `-m, --model`: Override the Gemini model (e.g. `gemini-3.5-flash-lite`, `gemini-3.7-flash`)
- `-y, --yes`: Auto-approve shell commands without confirmation
- `--max-steps`: Maximum tool-calling iterations per turn (default: `20`)

## Running Tests

```powershell
.\.venv\Scripts\python.exe -m pytest
```
