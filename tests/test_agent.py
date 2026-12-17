"""Unit tests for CodingAgent tool-calling loop and configuration."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from google.genai import errors as genai_errors
from google.genai import types

from coding_agent.agent import CodingAgent, ToolEvent


class _FakeModels:
    def __init__(self, responses: list[object]) -> None:
        self._responses = list(responses)
        self.calls: list[dict[str, object]] = []

    def generate_content(self, *, model: str, contents: list[object], config: object) -> object:
        self.calls.append({"model": model, "contents_len": len(contents), "config": config})
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class _FakeClient:
    def __init__(self, responses: list[object]) -> None:
        self.models = _FakeModels(responses)


def test_agent_executes_tool_call_and_returns_final_text(tmp_path: Path) -> None:
    tool_call = SimpleNamespace(
        name="write_file",
        args={"path": "hello.txt", "content": "world"},
    )
    first_resp = SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=types.Content(
                    role="model",
                    parts=[types.Part.from_function_call(name="write_file", args=tool_call.args)],
                )
            )
        ],
        function_calls=[tool_call],
        text="",
    )
    second_resp = SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=types.Content(
                    role="model",
                    parts=[types.Part.from_text(text="Created hello.txt.")],
                )
            )
        ],
        function_calls=[],
        text="Created hello.txt.",
    )

    events: list[ToolEvent] = []
    client = _FakeClient([first_resp, second_resp])
    agent = CodingAgent(
        workspace_root=tmp_path,
        model="gemini-3.5-flash-lite",
        client=client,
        on_tool_event=events.append,
    )

    reply = agent.run_turn("Create hello.txt with 'world'")
    assert reply == "Created hello.txt."
    assert (tmp_path / "hello.txt").read_text(encoding="utf-8") == "world"
    assert len(events) == 1
    assert events[0].name == "write_file"
    assert len(client.models.calls) == 2


def test_agent_falls_back_on_503(tmp_path: Path) -> None:
    err_503 = genai_errors.ServerError(503, {"error": {"message": "busy"}}, None)
    ok_resp = SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=types.Content(
                    role="model",
                    parts=[types.Part.from_text(text="Recovered on fallback.")],
                )
            )
        ],
        function_calls=[],
        text="Recovered on fallback.",
    )
    client = _FakeClient([err_503, ok_resp])
    agent = CodingAgent(
        workspace_root=tmp_path,
        model="gemini-primary",
        fallback_models=("gemini-fallback",),
        client=client,
    )

    assert agent.run_turn("ping") == "Recovered on fallback."
    assert [c["model"] for c in client.models.calls] == ["gemini-primary", "gemini-fallback"]
