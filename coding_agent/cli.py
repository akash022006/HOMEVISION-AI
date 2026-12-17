"""Interactive and one-shot CLI for the Gemini coding agent."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .agent import CodingAgent, ToolEvent


def _print_tool_event(event: ToolEvent) -> None:
    """Render a compact summary of each tool call to stderr."""
    args_summary = ", ".join(f"{k}={v!r}" for k, v in event.args.items())
    if len(args_summary) > 100:
        args_summary = args_summary[:97] + "..."
    first_line = event.output.splitlines()[0] if event.output else ""
    if len(first_line) > 100:
        first_line = first_line[:97] + "..."
    print(f"  [tool] {event.name}({args_summary}) -> {first_line}", file=sys.stderr)


def _prompt_command_approval(command: str) -> bool:
    """Ask the user before running a shell command."""
    try:
        answer = input(f"Allow shell command `{command}`? [y/N]: ").strip().lower()
    except EOFError:
        return False
    return answer in {"y", "yes"}


def _print_help() -> None:
    print(
        "Commands:\n"
        "  /help          Show this help message\n"
        "  /clear         Reset conversation history\n"
        "  /model <name>  Switch the active Gemini model\n"
        "  /exit          Exit the coding agent"
    )


def build_parser() -> argparse.ArgumentParser:
    """Create the CLI argument parser."""
    parser = argparse.ArgumentParser(
        prog="coding-agent",
        description="Gemini-powered local coding agent.",
    )
    parser.add_argument(
        "-p",
        "--prompt",
        help="Run a single prompt non-interactively and exit.",
    )
    parser.add_argument(
        "-w",
        "--workspace",
        default=".",
        help="Workspace root directory (default: current directory).",
    )
    parser.add_argument(
        "-m",
        "--model",
        default=None,
        help="Gemini model name (overrides GEMINI_MODEL).",
    )
    parser.add_argument(
        "--max-steps",
        type=int,
        default=20,
        help="Maximum tool-calling steps per turn (default: 20).",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Auto-approve shell commands without prompting.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = build_parser().parse_args(argv)
    workspace = Path(args.workspace).resolve()
    confirm_cb = None if args.yes else _prompt_command_approval

    try:
        agent = CodingAgent(
            workspace_root=workspace,
            model=args.model,
            max_steps=args.max_steps,
            confirm_command=confirm_cb,
            on_tool_event=_print_tool_event,
        )
    except ValueError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 1

    if args.prompt:
        reply = agent.run_turn(args.prompt)
        print(reply)
        return 0

    print(f"Coding Agent ready (workspace={workspace}, model={agent.model})")
    print("Type /help for commands, or Ctrl+C / /exit to quit.\n")

    while True:
        try:
            user_input = input("you> ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye.")
            return 0

        if not user_input:
            continue

        if user_input in {"/exit", "/quit"}:
            print("Goodbye.")
            return 0
        if user_input == "/help":
            _print_help()
            continue
        if user_input == "/clear":
            agent.reset()
            print("Conversation history cleared.")
            continue
        if user_input.startswith("/model"):
            parts = user_input.split(maxsplit=1)
            if len(parts) < 2 or not parts[1].strip():
                print(f"Current model: {agent.model}")
            else:
                agent.model = parts[1].strip()
                print(f"Switched model to: {agent.model}")
            continue

        try:
            reply = agent.run_turn(user_input)
        except Exception as exc:  # noqa: BLE001
            print(f"Error: {exc}", file=sys.stderr)
            continue

        print(f"\nagent>\n{reply}\n")
