"""Convenience wrapper: python scripts/seed.py [--reset]"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.seed import main

if __name__ == "__main__":
    main()
