"""Unit tests for WorkspaceTools."""

from __future__ import annotations

from pathlib import Path

import pytest

from coding_agent.tools import WorkspaceTools


def test_path_traversal_is_blocked(tmp_path: Path) -> None:
    tools = WorkspaceTools(tmp_path)
    with pytest.raises(ValueError, match="outside workspace"):
        tools.read_file("../outside.txt")
    with pytest.raises(ValueError, match="outside workspace"):
        tools.write_file("../escape.txt", "nope")


def test_write_read_edit_and_search(tmp_path: Path) -> None:
    tools = WorkspaceTools(tmp_path)

    create_msg = tools.write_file("src/app.py", "def greet():\n    return 'hi'\n")
    assert "Created src/app.py" in create_msg

    listing = tools.list_files()
    assert "src/" in listing
    assert "src/app.py" in listing

    read_out = tools.read_file("src/app.py", start_line=1, end_line=10)
    assert "1: def greet():" in read_out
    assert "2:     return 'hi'" in read_out

    edit_out = tools.edit_file("src/app.py", "return 'hi'", "return 'hello'")
    assert "Edited src/app.py" in edit_out

    search_out = tools.search_text("hello", file_glob="*.py")
    assert "src/app.py:2:" in search_out


def test_edit_rejects_ambiguous_target(tmp_path: Path) -> None:
    tools = WorkspaceTools(tmp_path)
    tools.write_file("dup.txt", "x = 1\nx = 1\n")
    result = tools.edit_file("dup.txt", "x = 1", "x = 2")
    assert "matched 2 times" in result


def test_run_command_respects_confirmation(tmp_path: Path) -> None:
    denied = WorkspaceTools(tmp_path, confirm_command=lambda _cmd: False)
    assert denied.run_command("echo secret") == "Command cancelled by user."

    allowed = WorkspaceTools(tmp_path, confirm_command=lambda _cmd: True)
    out = allowed.run_command("python -c \"print('ok')\"")
    assert "Exit code: 0" in out
    assert "ok" in out
