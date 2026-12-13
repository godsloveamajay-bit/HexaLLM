# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the embedded HexaLLM backend sidecar.

Builds a single-file `hexallm-backend` executable that the Tauri desktop app
ships and launches. The heavy training stack (torch / transformers / peft …) is
intentionally excluded: those imports only happen when a user kicks off model
training, and a desktop install should not carry ~3 GB of CUDA wheels.

Run via backend/build_sidecar.sh.
"""

from PyInstaller.utils.hooks import collect_all, collect_submodules

import os

datas = []
binaries = []
hiddenimports = []

# Speech-to-text stack (lazy-imported by the transcribe endpoint). Bundled so
# voice input works out of the box; the Whisper weights still download on first
# use, which is a model dependency like any other.
for _pkg in ("faster_whisper", "ctranslate2", "av", "onnxruntime"):
    _d, _b, _h = collect_all(_pkg)
    datas += _d
    binaries += _b
    hiddenimports += _h

hiddenimports += collect_submodules("app")
hiddenimports += collect_submodules("uvicorn")
hiddenimports += collect_submodules("sqlalchemy.dialects")
hiddenimports += collect_submodules("passlib.handlers")
hiddenimports += collect_submodules("websockets")
hiddenimports += [
    "jose.backends.cryptography_backend",
    "email_validator",
    "multipart",
    "python_multipart",
    "sse_starlette",
    "slowapi",
    "slowapi.util",
    "slowapi.extension",
    "pydantic_settings",
    "aiohttp",
    "bs4",
    "duckduckgo_search",
    "pypdf",
    "apscheduler",
    "psutil",
    "aiofiles",
    "dotenv",
    "h11",
    "httptools",
    "uvloop",
]

excludes = [
    # Training / GPU stack — lazy-imported, not needed in the desktop bundle.
    "torch",
    "torchvision",
    "torchaudio",
    "transformers",
    "peft",
    "datasets",
    "accelerate",
    "bitsandbytes",
    "triton",
    "nvidia",
    "tensorboard",
    "tensorflow",
    "keras",
    "sklearn",
    # Data/plotting libs pulled in transitively by the excluded stack.
    "matplotlib",
    "pandas",
    "pyarrow",
    "sympy",
    "networkx",
    # Dev / tooling.
    "IPython",
    "jupyter",
    "notebook",
    "pytest",
    "pytest_asyncio",
    "tkinter",
    "PyQt5",
    "PyQt6",
    "PySide2",
    "PySide6",
]

block_cipher = None

# macOS universal builds pass this through from build_sidecar.sh.
target_arch = os.environ.get("PYI_TARGET_ARCH") or None

a = Analysis(
    ["desktop_entry.py"],
    pathex=["."],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=excludes,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name="hexallm-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=target_arch,
    codesign_identity=None,
    entitlements_file=None,
)
