import sys
import subprocess
try:
    import pypdf
except ImportError:
    subprocess.check_call([sys.executable, "-m", "pip", "install", "pypdf"])
    import pypdf

try:
    reader = pypdf.PdfReader("Match_The_Model.pdf")
    text = ""
    for page in reader.pages:
        text += page.extract_text() + "\n"
    sys.stdout.reconfigure(encoding='utf-8')
    print(text)
except Exception as e:
    print(f"Error reading PDF: {e}")
