"""pytest 引导：确保仓库根目录在 sys.path，便于 `import api.deepseek_prior`。"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
