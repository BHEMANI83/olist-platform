import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent


def run(command: list[str], cwd: Path = ROOT) -> subprocess.Popen:
    return subprocess.Popen(command, cwd=cwd)


def main() -> None:
    api = run([sys.executable, "run_api.py"])
    frontend = run(
        ["npm", "run", "dev", "--", "--host", "127.0.0.1"],
        cwd=ROOT / "frontend",
    )
    try:
        api.wait()
        frontend.wait()
    except KeyboardInterrupt:
        api.terminate()
        frontend.terminate()


if __name__ == "__main__":
    main()
