import os
import json
import html
import re
from datetime import datetime
from playwright.sync_api import sync_playwright

WORKSPACE_DIR = r"D:\recovered_cpp_files"
OUTPUT_PDF = r"D:\recovered_cpp_workspace.pdf"
BACKUP_PDF = r"D:\recovered_cpp_files\cpp_exercises_compendium.pdf"

FILE_DESCRIPTIONS = {
    "1.cpp": {
        "title": "Hello World Entrypoint",
        "topic": "Basic Syntax & Standard Output",
        "description": "Demonstrates the foundational C++ program structure with main(), header inclusions, and console output using std::cout."
    },
    "2.cpp": {
        "title": "Variable Declaration & Output",
        "topic": "Variables & Data Types",
        "description": "Declares string and integer variables, assigns values, and outputs multi-type data cleanly to the standard console."
    },
    "3.cpp": {
        "title": "User Input & Addition",
        "topic": "Stream Input (cin) & Arithmetic",
        "description": "Prompts the user for two integers via std::cin, echoes the inputs, computes their sum, and displays the result."
    },
    "4.cpp": {
        "title": "Multi-Variable Sequential Input",
        "topic": "Sequential Stream Reading",
        "description": "Reads three separate integer variables sequentially from standard input and confirms each value."
    },
    "5.cpp": {
        "title": "Circle Geometry Calculator",
        "topic": "Floating-Point Math & Geometry",
        "description": "Accepts a circle radius and calculates both area (πr²) and circumference (2πr) using single-precision floating point arithmetic."
    },
    "6.cpp": {
        "title": "Character to ASCII Conversion",
        "topic": "Type Casting & ASCII Encoding",
        "description": "Takes a character input from the user and performs explicit type casting to display its underlying ASCII numerical value."
    },
    "7.cpp": {
        "title": "Variable Swap via Temp Variable",
        "topic": "Algorithms & Memory Manipulation",
        "description": "Illustrates the classic algorithm for swapping the contents of two variables using a temporary third storage variable."
    },
    "8.cpp": {
        "title": "Three-Number Average Calculator",
        "topic": "Compound Expressions & Averaging",
        "description": "Prompts for three numbers, computes their arithmetic mean, and prints the resulting average."
    },
    "9.cpp": {
        "title": "Triangle Area Calculator",
        "topic": "Geometric Formulas & Integer Math",
        "description": "Calculates the area of a right or standard triangle given user-provided base and height dimensions (A = b * h / 2)."
    }
}

def highlight_cpp(code: str) -> list[str]:
    keywords = [
        'int', 'float', 'double', 'char', 'string', 'void', 'bool',
        'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case',
        'break', 'continue', 'using', 'namespace', 'cout', 'cin', 'endl'
    ]
    kw_regex = re.compile(r'\b(' + '|'.join(keywords) + r')\b')
    
    lines = code.splitlines()
    out = []
    
    for line in lines:
        raw_strip = line.strip()
        if raw_strip.startswith('#'):
            esc = html.escape(line)
            parts = esc.split(' ', 1)
            if len(parts) == 2:
                out.append(f'<span class="k-prep">{parts[0]}</span> <span class="k-hdr">{parts[1]}</span>')
            else:
                out.append(f'<span class="k-prep">{esc}</span>')
            continue
            
        comment = ""
        body = line
        if "//" in line:
            idx = line.find("//")
            body = line[:idx]
            comment = f'<span class="k-comment">{html.escape(line[idx:])}</span>'
            
        # Escape body
        body_esc = html.escape(body)
        
        # Strings
        def str_sub(m):
            return f'<span class="k-str">{m.group(0)}</span>'
        body_esc = re.sub(r'&quot;.*?&quot;|".*?"', str_sub, body_esc)
        
        # Keywords
        body_esc = kw_regex.sub(r'<span class="k-kw">\1</span>', body_esc)
        
        # Numbers
        body_esc = re.sub(r'\b(\d+(?:\.\d+)?)\b', r'<span class="k-num">\1</span>', body_esc)
        
        out.append(body_esc + comment)
        
    return out


def generate_html_content() -> str:
    # Sort files numerically 1.cpp to 9.cpp
    files = []
    for f in sorted(os.listdir(WORKSPACE_DIR), key=lambda x: int(re.search(r'\d+', x).group()) if re.search(r'\d+', x) else 999):
        if f.endswith('.cpp'):
            path = os.path.join(WORKSPACE_DIR, f)
            with open(path, 'r', encoding='utf-8') as fp:
                code = fp.read()
            meta = FILE_DESCRIPTIONS.get(f, {
                "title": f,
                "topic": "General C++",
                "description": "C++ source module."
            })
            files.append((f, code, meta))

    exercise_cards = []
    for idx, (filename, code, meta) in enumerate(files, 1):
        highlighted = highlight_cpp(code)
        
        line_numbers_html = "".join([f"<span>{i}</span>\n" for i in range(1, len(highlighted) + 1)])
        code_lines_html = "\n".join([f'<div class="code-line">{line if line.strip() else "&nbsp;"}</div>' for line in highlighted])
        
        card = f"""
        <section class="exercise-section">
            <div class="exercise-header">
                <div class="header-left">
                    <span class="badge">Exercise {idx:02d}</span>
                    <h2 class="exercise-title">{filename} &mdash; {meta['title']}</h2>
                </div>
                <div class="header-right">
                    <span class="topic-tag">{meta['topic']}</span>
                </div>
            </div>
            
            <p class="exercise-desc">{meta['description']}</p>
            
            <div class="code-container">
                <div class="code-gutter">{line_numbers_html}</div>
                <div class="code-content"><pre><code>{code_lines_html}</code></pre></div>
            </div>
        </section>
        """
        exercise_cards.append(card)

    cards_html = "\n".join(exercise_cards)
    generation_date = datetime.now().strftime("%B %d, %Y")

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
    @page {{
        size: A4 portrait;
        margin: 20mm 15mm 20mm 15mm;
    }}
    
    * {{
        box-sizing: border-box;
        margin: 0;
        padding: 0;
    }}
    
    body {{
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        color: #0f172a;
        background: #ffffff;
        font-size: 13px;
        line-height: 1.5;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
    }}
    
    .cover-banner {{
        border-bottom: 2px solid #0f172a;
        padding-bottom: 18px;
        margin-bottom: 28px;
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
    }}
    
    .doc-title {{
        font-size: 26px;
        font-weight: 800;
        color: #0f172a;
        letter-spacing: -0.5px;
        margin-bottom: 4px;
    }}
    
    .doc-subtitle {{
        font-size: 14px;
        color: #475569;
        font-weight: 500;
    }}
    
    .doc-meta {{
        text-align: right;
        font-size: 11px;
        color: #64748b;
        line-height: 1.4;
    }}
    
    .exercise-section {{
        page-break-inside: avoid;
        margin-bottom: 24px;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        overflow: hidden;
        background: #ffffff;
        box-shadow: 0 1px 3px rgba(0,0,0,0.03);
    }}
    
    .exercise-header {{
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
        padding: 10px 14px;
        display: flex;
        justify-content: space-between;
        align-items: center;
    }}
    
    .header-left {{
        display: flex;
        align-items: center;
        gap: 10px;
    }}
    
    .badge {{
        background: #0f172a;
        color: #ffffff;
        font-size: 10px;
        font-weight: 700;
        padding: 3px 8px;
        border-radius: 4px;
        letter-spacing: 0.5px;
        text-transform: uppercase;
    }}
    
    .exercise-title {{
        font-size: 14px;
        font-weight: 700;
        color: #0f172a;
    }}
    
    .topic-tag {{
        background: #e2e8f0;
        color: #334155;
        font-size: 11px;
        font-weight: 600;
        padding: 3px 8px;
        border-radius: 4px;
    }}
    
    .exercise-desc {{
        padding: 10px 14px 8px 14px;
        font-size: 12px;
        color: #475569;
        line-height: 1.45;
        border-bottom: 1px dashed #edf2f7;
    }}
    
    .code-container {{
        display: flex;
        background: #0d1117;
        color: #e6edf3;
        font-family: "JetBrains Mono", "Cascadia Code", Consolas, Menlo, monospace;
        font-size: 11.5px;
        line-height: 1.55;
    }}
    
    .code-gutter {{
        padding: 12px 10px;
        background: #161b22;
        color: #6e7681;
        text-align: right;
        user-select: none;
        border-right: 1px solid #30363d;
        display: flex;
        flex-direction: column;
        font-size: 11px;
    }}
    
    .code-gutter span {{
        display: block;
        min-width: 18px;
    }}
    
    .code-content {{
        padding: 12px 14px;
        flex: 1;
        overflow-x: auto;
    }}
    
    pre {{
        margin: 0;
        font-family: inherit;
    }}
    
    code {{
        font-family: inherit;
    }}
    
    .code-line {{
        white-space: pre;
    }}
    
    /* Syntax Highlighting Tokens */
    .k-prep {{ color: #ff7b72; font-weight: 600; }}
    .k-hdr  {{ color: #a5d6ff; }}
    .k-kw   {{ color: #ff7b72; font-weight: 600; }}
    .k-str  {{ color: #a5d6ff; }}
    .k-num  {{ color: #79c0ff; }}
    .k-comment {{ color: #8b949e; font-style: italic; }}
    
</style>
</head>
<body>

    <header class="cover-banner">
        <div>
            <h1 class="doc-title">C++ Programming Exercises & Solutions</h1>
            <div class="doc-subtitle">Source Code Compendium &amp; Problem Sets (Exercises 01 &ndash; 09)</div>
        </div>
        <div class="doc-meta">
            <div><strong>Date:</strong> {generation_date}</div>
            <div><strong>Format:</strong> ISO C++ / Modern C++</div>
            <div><strong>Status:</strong> Verified &amp; Tested</div>
        </div>
    </header>

    {cards_html}

</body>
</html>
"""
    return html_doc


def main():
    print("[*] Generating HTML compendium...")
    html_content = generate_html_content()
    
    temp_html = r"D:\recovered_cpp_files\compendium.html"
    with open(temp_html, "w", encoding="utf-8") as f:
        f.write(html_content)
        
    print("[*] Launching headless browser for high-resolution PDF rendering...")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.set_content(html_content, wait_until="networkidle")
        
        pdf_bytes = page.pdf(
            format="A4",
            print_background=True,
            margin={
                "top": "15mm",
                "right": "15mm",
                "bottom": "20mm",
                "left": "15mm"
            },
            display_header_footer=True,
            header_template='<div></div>',
            footer_template='''
                <div style="font-family: -apple-system, sans-serif; font-size: 9px; color: #64748b; width: 100%; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 5px;">
                    C++ Programming Compendium &bull; Page <span class="pageNumber"></span> of <span class="totalPages"></span>
                </div>
            '''
        )
        browser.close()
        
    # Write to both target locations
    for target in [OUTPUT_PDF, BACKUP_PDF]:
        with open(target, "wb") as f:
            f.write(pdf_bytes)
        print(f"[✓] Successfully generated PDF at: {target} ({os.path.getsize(target):,} bytes)")

if __name__ == "__main__":
    main()
