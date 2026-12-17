"""Core Gemini coding agent loop with tool calling and conversation state."""

from __future__ import annotations

import inspect
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from dotenv import load_dotenv
from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from .tools import WorkspaceTools

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_FALLBACK_MODELS = ("gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.7-flash")

SYSTEM_PROMPT = """You are an expert AI coding agent operating inside a local project workspace.

Guidelines:
- Inspect files before editing them (`list_files`, `search_text`, `read_file`).
- Prefer `edit_file` for targeted changes to existing files and `write_file` for new files or complete rewrites.
- Use `run_command` to run tests, linters, or scripts to verify your changes whenever appropriate.
- Keep explanations concise and report only file paths, symbols, and command outputs you directly observed.
"""


@dataclass(frozen=True)
class ToolEvent:
    """Represents a single tool call and its result during an agent turn."""

    name: str
    args: dict[str, Any]
    output: str


def resolve_api_key(
    explicit_key: str | None = None,
    env_paths: tuple[Path, ...] = (),
) -> str:
    """Load GEMINI_API_KEY from argument, candidate .env files, or environment."""
    if explicit_key:
        return explicit_key.strip()

    for env_path in env_paths:
        if env_path.exists():
            load_dotenv(dotenv_path=env_path, override=False)
    load_dotenv(override=False)

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError(
            "GEMINI_API_KEY is not set. Add it to .env or set the GEMINI_API_KEY environment variable."
        )
    return api_key


class CodingAgent:
    """Stateful Gemini coding agent that executes workspace tools."""

    def __init__(
        self,
        workspace_root: str | Path = ".",
        *,
        model: str | None = None,
        api_key: str | None = None,
        client: Any | None = None,
        max_steps: int = 20,
        confirm_command: Callable[[str], bool] | None = None,
        on_tool_event: Callable[[ToolEvent], None] | None = None,
        fallback_models: tuple[str, ...] = DEFAULT_FALLBACK_MODELS,
    ) -> None:
        self.workspace_root = Path(workspace_root).resolve()
        project_env = Path(__file__).resolve().parent.parent / ".env"
        candidate_envs = (self.workspace_root / ".env", project_env)
        if client is None:
            resolved_key = resolve_api_key(
                explicit_key=api_key,
                env_paths=candidate_envs,
            )
            self.client = genai.Client(api_key=resolved_key)
        else:
            for env_file in candidate_envs:
                if env_file.exists():
                    load_dotenv(dotenv_path=env_file, override=False)
            self.client = client

        self.model = model or os.getenv("GEMINI_MODEL", "").strip() or DEFAULT_MODEL
        self.fallback_models = fallback_models
        self.max_steps = max(1, max_steps)
        self.on_tool_event = on_tool_event

        self.tools = WorkspaceTools(
            workspace_root=self.workspace_root,
            confirm_command=confirm_command,
        )
        self._tool_callables = self.tools.as_tool_list()
        self._tool_map: dict[str, Callable[..., str]] = {
            fn.__name__: fn for fn in self._tool_callables
        }
        self.history: list[types.Content] = []

    def reset(self) -> None:
        """Clear conversation history."""
        self.history.clear()

    def _candidate_models(self) -> list[str]:
        """Return ordered unique models to try when transient 429/503 errors occur."""
        seen: list[str] = [self.model]
        for candidate in self.fallback_models:
            if candidate not in seen:
                seen.append(candidate)
        return seen

    def _generate(self, config: types.GenerateContentConfig) -> Any:
        """Call Gemini generate_content with fallback on transient availability errors."""
        last_error: Exception | None = None
        for model_name in self._candidate_models():
            try:
                return self.client.models.generate_content(
                    model=model_name,
                    contents=self.history,
                    config=config,
                )
            except genai_errors.APIError as exc:
                if exc.code in (429, 503):
                    last_error = exc
                    continue
                raise
        if last_error is not None:
            raise last_error
        raise RuntimeError("No candidate models configured.")

    def _execute_tool(self, name: str, raw_args: dict[str, Any] | None) -> str:
        """Invoke a registered workspace tool safely and return string output."""
        fn = self._tool_map.get(name)
        if fn is None:
            return f"Error: Unknown tool '{name}'."

        args = dict(raw_args or {})
        sig = inspect.signature(fn)
        filtered_args = {k: v for k, v in args.items() if k in sig.parameters}
        try:
            output = fn(**filtered_args)
        except Exception as exc:  # noqa: BLE001 - surface tool errors back to the model
            output = f"Error executing {name}: {exc}"

        if self.on_tool_event is not None:
            self.on_tool_event(ToolEvent(name=name, args=filtered_args, output=output))
        return output

    def run_turn(self, prompt: str) -> str:
        """Send a user prompt and run the tool-calling loop until a final reply."""
        self.history.append(
            types.Content(role="user", parts=[types.Part.from_text(text=prompt)])
        )
        config = types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            tools=self._tool_callables,
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            temperature=0.2,
        )

        for _ in range(self.max_steps):
            response = self._generate(config)
            candidates = getattr(response, "candidates", None) or []
            if candidates and getattr(candidates[0], "content", None) is not None:
                self.history.append(candidates[0].content)

            function_calls = getattr(response, "function_calls", None) or []
            if not function_calls:
                return (getattr(response, "text", None) or "").strip()

            response_parts: list[types.Part] = []
            for call in function_calls:
                result = self._execute_tool(call.name, call.args)
                response_parts.append(
                    types.Part.from_function_response(
                        name=call.name,
                        response={"result": result},
                    )
                )
            self.history.append(types.Content(role="user", parts=response_parts))

        return (
            f"Stopped after reaching the maximum of {self.max_steps} tool steps. "
            "Ask me to continue if more work is needed."
        )
