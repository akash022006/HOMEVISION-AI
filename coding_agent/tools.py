"""Workspace-scoped filesystem and shell tools for the coding agent."""

from __future__ import annotations

import fnmatch
import os
import re
import subprocess
from pathlib import Path
from typing import Callable

IGNORED_DIRS = frozenset({
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    "node_modules",
    ".pytest_cache",
    ".mypy_cache",
})

MAX_OUTPUT_CHARS = 12_000


def _truncate(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    """Truncate overly long tool output to keep the model context bounded."""
    if len(text) <= limit:
        return text
    half = limit // 2
    omitted = len(text) - limit
    return f"{text[:half]}\n... [{omitted} chars omitted] ...\n{text[-half:]}"


class WorkspaceTools:
    """Provides safe, workspace-pinned file and command tools."""

    def __init__(
        self,
        workspace_root: str | Path,
        confirm_command: Callable[[str], bool] | None = None,
    ) -> None:
        self.workspace_root = Path(workspace_root).resolve()
        self.confirm_command = confirm_command

    def _resolve_path(self, path: str) -> Path:
        """Resolve a path and enforce that it stays inside workspace_root."""
        candidate = Path(path)
        resolved = (
            candidate.resolve()
            if candidate.is_absolute()
            else (self.workspace_root / candidate).resolve()
        )
        if not resolved.is_relative_to(self.workspace_root):
            raise ValueError(
                f"Access denied: '{path}' resolves outside workspace '{self.workspace_root}'."
            )
        return resolved

    def _format_rel(self, path: Path) -> str:
        """Format a path relative to workspace_root using forward slashes."""
        rel = path.relative_to(self.workspace_root)
        return "." if str(rel) == "." else rel.as_posix()

    def list_files(self, directory: str = ".", max_depth: int = 3) -> str:
        """List files and directories inside the workspace.

        Args:
            directory: Relative directory path inside the workspace (default ".").
            max_depth: Maximum folder recursion depth (default 3).
        """
        root = self._resolve_path(directory)
        if not root.exists():
            return f"Error: Directory '{directory}' does not exist."
        if not root.is_dir():
            return f"Error: '{directory}' is not a directory."

        entries: list[str] = []
        root_parts = len(root.parts)

        for current_root, dirs, files in os.walk(root):
            current_path = Path(current_root)
            depth = len(current_path.parts) - root_parts
            dirs[:] = sorted(d for d in dirs if d not in IGNORED_DIRS)

            if depth >= max_depth:
                dirs[:] = []

            for name in dirs:
                entries.append(f"{self._format_rel(current_path / name)}/")
            for name in sorted(files):
                entries.append(self._format_rel(current_path / name))
            if len(entries) >= 300:
                entries.append("... [truncated at 300 entries]")
                break

        return "\n".join(entries) if entries else "(empty directory)"

    def search_text(
        self,
        pattern: str,
        directory: str = ".",
        file_glob: str = "*",
    ) -> str:
        """Search for a regex pattern across files in the workspace.

        Args:
            pattern: Regular expression pattern to search for.
            directory: Relative directory to search in (default ".").
            file_glob: Filename glob filter such as "*.py" (default "*").
        """
        root = self._resolve_path(directory)
        if not root.exists():
            return f"Error: Directory '{directory}' does not exist."

        try:
            regex = re.compile(pattern)
        except re.error as exc:
            return f"Error: Invalid regex '{pattern}': {exc}"

        matches: list[str] = []
        for current_root, dirs, files in os.walk(root):
            dirs[:] = sorted(d for d in dirs if d not in IGNORED_DIRS)
            current_path = Path(current_root)
            for name in sorted(files):
                if not fnmatch.fnmatch(name, file_glob):
                    continue
                file_path = current_path / name
                try:
                    content = file_path.read_text(encoding="utf-8")
                except (OSError, UnicodeDecodeError):
                    continue

                rel_name = self._format_rel(file_path)
                for line_no, line in enumerate(content.splitlines(), start=1):
                    if regex.search(line):
                        matches.append(f"{rel_name}:{line_no}: {line.rstrip()}")
                        if len(matches) >= 100:
                            matches.append("... [truncated at 100 matches]")
                            return "\n".join(matches)

        return "\n".join(matches) if matches else "No matches found."

    def read_file(self, path: str, start_line: int = 1, end_line: int = 200) -> str:
        """Read a UTF-8 text file with 1-based line numbers.

        Args:
            path: Relative path to the file inside the workspace.
            start_line: 1-based starting line number (default 1).
            end_line: 1-based inclusive ending line number (default 200).
        """
        file_path = self._resolve_path(path)
        if not file_path.exists():
            return f"Error: File '{path}' does not exist."
        if file_path.is_dir():
            return f"Error: '{path}' is a directory, not a file."

        start = max(1, start_line)
        end = max(start, end_line)
        try:
            lines = file_path.read_text(encoding="utf-8").splitlines()
        except UnicodeDecodeError:
            return f"Error: '{path}' is not a UTF-8 text file."

        total = len(lines)
        if total == 0:
            return f"({self._format_rel(file_path)} is empty)"
        if start > total:
            return f"Error: start_line {start} exceeds file length ({total} lines)."

        slice_end = min(end, total)
        numbered = [
            f"{idx}: {lines[idx - 1]}" for idx in range(start, slice_end + 1)
        ]
        header = f"File: {self._format_rel(file_path)} (lines {start}-{slice_end} of {total})"
        return _truncate(header + "\n" + "\n".join(numbered))

    def write_file(self, path: str, content: str) -> str:
        """Create or overwrite a UTF-8 text file inside the workspace.

        Args:
            path: Relative file path inside the workspace.
            content: Complete file contents to write.
        """
        file_path = self._resolve_path(path)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        existed = file_path.exists()
        file_path.write_text(content, encoding="utf-8")
        action = "Updated" if existed else "Created"
        return f"{action} {self._format_rel(file_path)} ({len(content)} chars)."

    def edit_file(self, path: str, target: str, replacement: str) -> str:
        """Replace an exact, unique substring inside an existing workspace file.

        Args:
            path: Relative file path inside the workspace.
            target: Exact text snippet to replace (must occur exactly once).
            replacement: Replacement text.
        """
        file_path = self._resolve_path(path)
        if not file_path.exists():
            return f"Error: File '{path}' does not exist."
        if not target:
            return "Error: 'target' must not be empty."

        original = file_path.read_text(encoding="utf-8")
        count = original.count(target)
        if count == 0:
            return f"Error: Target snippet not found in '{self._format_rel(file_path)}'."
        if count > 1:
            return (
                f"Error: Target snippet matched {count} times in '{self._format_rel(file_path)}'. "
                "Provide more surrounding lines so it is unique."
            )

        updated = original.replace(target, replacement, 1)
        file_path.write_text(updated, encoding="utf-8")
        return f"Edited {self._format_rel(file_path)}."

    def run_command(self, command: str, timeout_seconds: int = 30) -> str:
        """Execute a shell command inside the workspace root directory.

        Args:
            command: Shell command to execute.
            timeout_seconds: Maximum execution time in seconds (default 30).
        """
        if self.confirm_command is not None and not self.confirm_command(command):
            return "Command cancelled by user."

        try:
            result = subprocess.run(
                command,
                cwd=self.workspace_root,
                shell=True,
                capture_output=True,
                text=True,
                timeout=max(1, timeout_seconds),
            )
        except subprocess.TimeoutExpired:
            return f"Error: Command timed out after {timeout_seconds}s."
        except OSError as exc:
            return f"Error: Failed to execute command: {exc}"

        parts = [f"Exit code: {result.returncode}"]
        if result.stdout:
            parts.append(f"STDOUT:\n{result.stdout.rstrip()}")
        if result.stderr:
            parts.append(f"STDERR:\n{result.stderr.rstrip()}")
        return _truncate("\n".join(parts))

    def as_tool_list(self) -> list[Callable[..., str]]:
        """Return the list of tool callables exposed to Gemini."""
        return [
            self.list_files,
            self.search_text,
            self.read_file,
            self.write_file,
            self.edit_file,
            self.run_command,
        ]
