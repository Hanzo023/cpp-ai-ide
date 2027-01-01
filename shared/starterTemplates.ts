// =============================================================================
// Curated Starter Templates Registry (Drafting Slate Educational Presets)
// =============================================================================

import type { PseudocodeDialectId, SupportedLanguageId } from './types';

export type StarterTemplateCategory =
  | 'cpp'
  | 'debugging'
  | 'algorithms'
  | 'education'
  | 'data';

export interface StarterTemplate {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  fileName: string;
  language: SupportedLanguageId;
  category: StarterTemplateCategory;
  difficulty: 'Beginner' | 'Intermediate';
  tags: string[];
  code: string;
  stdin?: string;
  expectedStdout?: string;
  dialect?: PseudocodeDialectId;
}

export const STARTER_TEMPLATE_CATEGORIES: Array<{
  id: 'all' | StarterTemplateCategory;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'cpp', label: 'C++23' },
  { id: 'debugging', label: 'Debugging' },
  { id: 'algorithms', label: 'Algorithms' },
  { id: 'education', label: 'Education' },
  { id: 'data', label: 'SQL & Data' },
];

export const CURATED_STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'cpp23-hello-algorithms',
    title: 'C++23 Hello & Algorithms',
    subtitle: 'std::ranges::sort, projections, and views pipeline',
    description:
      'Modern C++23 pipeline sorting structured records with projections and filtering top performers via std::views.',
    fileName: 'algorithms_ranges.cpp',
    language: 'cpp',
    category: 'cpp',
    difficulty: 'Beginner',
    tags: ['C++23', 'ranges', 'sort', 'views'],
    code: `#include <algorithm>
#include <iostream>
#include <ranges>
#include <string>
#include <vector>

struct Submission {
    std::string student;
    int score;
};

int main() {
    std::vector<Submission> board = {
        {"Dara", 88},
        {"Sokha", 96},
        {"Lin", 74},
        {"Malis", 92},
        {"Kosal", 81},
    };

    // Sort descending by score using a C++20/23 projection
    std::ranges::sort(board, std::ranges::greater{}, &Submission::score);

    std::cout << "Honors Roll (>= 85):\\n";
    auto honors = board | std::views::filter([](const Submission& s) {
        return s.score >= 85;
    });

    for (const auto& [student, score] : honors) {
        std::cout << "  " << student << ": " << score << "\\n";
    }
    return 0;
}
`,
    expectedStdout: `Honors Roll (>= 85):
  Sokha: 96
  Malis: 92
  Dara: 88
`,
  },
  {
    id: 'cpp-ub-bug-lab',
    title: 'C++ Pointer / UB Bug Lab',
    subtitle: 'Intentional out-of-bounds & dangling reference bugs for ASan/UBSan or Auto-Fix',
    description:
      'Two classic memory-safety bugs in one minimal harness. Run with sanitizers or trigger AI Auto-Fix to diagnose and patch both.',
    fileName: 'ub_bug_lab.cpp',
    language: 'cpp',
    category: 'debugging',
    difficulty: 'Intermediate',
    tags: ['UBSan', 'ASan', 'Auto-Fix', 'Pointers'],
    code: `#include <iostream>
#include <vector>

// BUG 1: Returns a dangling reference to a stack-local variable.
// Fix: return by value (int) instead of const int&.
const int& computeBonus(int base) {
    int bonus = base * 2 + 5;
    return bonus;
}

// BUG 2: Off-by-one loop accesses scores[scores.size()] out of bounds.
// Fix: iterate with i < scores.size() (or a range-based for loop).
int sumScores(const std::vector<int>& scores) {
    int total = 0;
    for (std::size_t i = 0; i <= scores.size(); ++i) {
        total += scores[i];
    }
    return total;
}

int main() {
    std::vector<int> scores = {10, 20, 30, 40};
    const int& bonus = computeBonus(10);
    int total = sumScores(scores);

    std::cout << "Total = " << total << ", Bonus = " << bonus << "\\n";
    return 0;
}
`,
  },
  {
    id: 'cpp-competitive-dp-grid',
    title: 'C++ Competitive DP Grid',
    subtitle: 'Minimum path cost on an R x C grid with sample stdin/stdout',
    description:
      'Bottom-up 2D dynamic programming template with fast I/O and pre-filled test input for competitive programming practice.',
    fileName: 'dp_grid_paths.cpp',
    language: 'cpp',
    category: 'algorithms',
    difficulty: 'Intermediate',
    tags: ['DP', 'Grid', 'stdin', 'Competitive'],
    code: `#include <algorithm>
#include <iostream>
#include <limits>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int rows = 0;
    int cols = 0;
    if (!(std::cin >> rows >> cols) || rows <= 0 || cols <= 0) {
        return 0;
    }

    std::vector<std::vector<int>> grid(rows, std::vector<int>(cols));
    for (int r = 0; r < rows; ++r) {
        for (int c = 0; c < cols; ++c) {
            std::cin >> grid[r][c];
        }
    }

    const int INF = std::numeric_limits<int>::max() / 4;
    std::vector<int> dp(cols, INF);
    dp[0] = 0;

    for (int r = 0; r < rows; ++r) {
        dp[0] += grid[r][0];
        for (int c = 1; c < cols; ++c) {
            dp[c] = std::min(dp[c], dp[c - 1]) + grid[r][c];
        }
    }

    std::cout << "Min Path Cost: " << dp[cols - 1] << "\\n";
    return 0;
}
`,
    stdin: `3 3
1 3 1
1 5 1
4 2 1
`,
    expectedStdout: `Min Path Cost: 7
`,
  },
  {
    id: 'khmer-cs-beginner-io',
    title: 'Khmer CS Beginner I/O (C++)',
    subtitle: 'Bilingual Khmer + English comments for introductory C++ I/O & grading',
    description:
      'Clean English C++ source with concise Khmer & English comments covering standard input, arithmetic averages, and conditionals.',
    fileName: 'khmer_intro_io.cpp',
    language: 'cpp',
    category: 'education',
    difficulty: 'Beginner',
    tags: ['Khmer', 'Beginner', 'I/O', 'C++'],
    code: `#include <iomanip>
#include <iostream>
#include <string>

// គណនាពិន្ទុមធ្យម និងនិទ្ទេស (Calculate average score and letter grade)
char computeGrade(double avg) {
    if (avg >= 90.0) return 'A';
    if (avg >= 80.0) return 'B';
    if (avg >= 70.0) return 'C';
    if (avg >= 60.0) return 'D';
    return 'F';
}

int main() {
    std::string studentName;
    double mathScore = 0.0;
    double csScore = 0.0;
    double physicsScore = 0.0;

    // អានឈ្មោះសិស្ស និងពិន្ទុទាំង ៣ មុខវិជ្ជា (Read student name and 3 subject scores)
    if (!(std::cin >> studentName >> mathScore >> csScore >> physicsScore)) {
        std::cout << "Input format: <Name> <Math> <CS> <Physics>\\n";
        return 0;
    }

    // គណនាមធ្យមភាគ (Compute average)
    double average = (mathScore + csScore + physicsScore) / 3.0;
    char grade = computeGrade(average);

    // បង្ហាញលទ្ធផល (Display formatted result)
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "Student: " << studentName << "\\n";
    std::cout << "Average: " << average << "\\n";
    std::cout << "Grade:   " << grade << "\\n";
    return 0;
}
`,
    stdin: `Sophea 88 94 82
`,
    expectedStdout: `Student: Sophea
Average: 88.00
Grade:   B
`,
  },
  {
    id: 'sql-joins-aggregation',
    title: 'SQL Joins & Aggregation',
    subtitle: 'Executable SQLite schema with JOIN, GROUP BY, and HAVING',
    description:
      'Runs offline in the WebAssembly SQLite engine. Builds a normalized two-table schema and aggregates department payroll metrics.',
    fileName: 'joins_aggregation.sql',
    language: 'sql',
    category: 'data',
    difficulty: 'Beginner',
    tags: ['SQLite', 'JOIN', 'GROUP BY', 'Offline'],
    code: `-- Department & Engineer Payroll Schema (SQLite / sql.js)
CREATE TABLE departments (
    dept_id INTEGER PRIMARY KEY,
    dept_name TEXT NOT NULL
);

CREATE TABLE engineers (
    emp_id INTEGER PRIMARY KEY,
    full_name TEXT NOT NULL,
    dept_id INTEGER NOT NULL REFERENCES departments(dept_id),
    salary_usd INTEGER NOT NULL
);

INSERT INTO departments (dept_id, dept_name) VALUES
    (1, 'Compilers'),
    (2, 'Systems'),
    (3, 'AI Runtime');

INSERT INTO engineers (emp_id, full_name, dept_id, salary_usd) VALUES
    (101, 'Vannak', 1, 92000),
    (102, 'Sreymom', 1, 104000),
    (103, 'Chann', 2, 89000),
    (104, 'Bora', 2, 95000),
    (105, 'Kanya', 3, 118000),
    (106, 'Rithy', 3, 112000);

SELECT
    d.dept_name AS department,
    COUNT(e.emp_id) AS headcount,
    ROUND(AVG(e.salary_usd), 2) AS avg_salary_usd,
    MAX(e.salary_usd) AS top_salary_usd
FROM departments d
INNER JOIN engineers e ON e.dept_id = d.dept_id
GROUP BY d.dept_id, d.dept_name
HAVING COUNT(e.emp_id) >= 2
ORDER BY avg_salary_usd DESC;
`,
  },
  {
    id: 'cambridge-pseudocode-loop-array',
    title: 'Cambridge Pseudocode Loop & Array',
    subtitle: 'IGCSE / A-Level 1-indexed array traversal, max, and average',
    description:
      'Runs offline with step-by-step memory inspection in the Pseudocode worker using Cambridge DECLARE, ARRAY[1:5], and FOR..NEXT syntax.',
    fileName: 'cambridge_scores.pseudo',
    language: 'pseudocode',
    dialect: 'cambridge',
    category: 'algorithms',
    difficulty: 'Beginner',
    tags: ['Cambridge', 'IGCSE', 'Array', 'Offline'],
    code: `// Cambridge IGCSE / A-Level: Array Traversal & Maximum
DECLARE Scores : ARRAY[1:5] OF INTEGER
DECLARE Index : INTEGER
DECLARE Total : INTEGER
DECLARE Highest : INTEGER
DECLARE Average : REAL

Scores[1] <- 78
Scores[2] <- 92
Scores[3] <- 85
Scores[4] <- 64
Scores[5] <- 96

Total <- 0
Highest <- Scores[1]

FOR Index <- 1 TO 5
    Total <- Total + Scores[Index]
    IF Scores[Index] > Highest THEN
        Highest <- Scores[Index]
    ENDIF
    OUTPUT "Score[", Index, "] = ", Scores[Index]
NEXT Index

Average <- Total / 5
OUTPUT "Total = ", Total
OUTPUT "Highest = ", Highest
OUTPUT "Average = ", Average
`,
    expectedStdout: `Score[1] = 78
Score[2] = 92
Score[3] = 85
Score[4] = 64
Score[5] = 96
Total = 415
Highest = 96
Average = 83
`,
  },
];

export function getStarterTemplateById(id: string): StarterTemplate | undefined {
  return CURATED_STARTER_TEMPLATES.find((t) => t.id === id);
}

/**
 * Returns minimal, unobtrusive starter boilerplate for newly created workspace
 * files based on file extension. Returns an empty string for plain text or
 * unknown extensions so callers never inject noise into non-code files.
 */
export function getDefaultNewFileBoilerplate(fileName: string): string {
  const trimmed = (fileName || '').trim();
  if (!trimmed) return '';

  const base = trimmed.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return '';
  }

  const ext = base.slice(dotIdx);
  switch (ext) {
    case '.cpp':
    case '.cc':
    case '.cxx':
      return `#include <iostream>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}\n`;
    case '.c':
      return `#include <stdio.h>\n\nint main(void) {\n    \n    return 0;\n}\n`;
    case '.h':
    case '.hpp':
    case '.hh':
      return `#pragma once\n\n`;
    case '.py':
      return `def main() -> None:\n    pass\n\n\nif __name__ == "__main__":\n    main()\n`;
    case '.html':
    case '.htm':
      return `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>Document</title>\n</head>\n<body>\n  \n</body>\n</html>\n`;
    case '.sql':
      return `-- SQLite query\nSELECT 1 AS ok;\n`;
    case '.pseudo':
    case '.algo':
      return `BEGIN\n    \nEND\n`;
    default:
      return '';
  }
}
