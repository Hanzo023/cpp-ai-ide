import fs from 'fs';
import path from 'path';
import { ProjectFile } from '../../src/types';

export class WorkspaceService {
  private workspaceDir: string;

  constructor() {
    this.workspaceDir = path.resolve(process.cwd(), 'workspace');
    if (!fs.existsSync(this.workspaceDir)) {
      fs.mkdirSync(this.workspaceDir, { recursive: true });
      this.seedDefaultFiles();
    }
  }

  private seedDefaultFiles() {
    const samples: { name: string; content: string }[] = [
      {
        name: 'main.cpp',
        content: `#include <iostream>
using namespace std;

// Function prototype
int calculateSum(int a, int b) {
    return a + b;
}

int main() {
    cout << "=== Welcome to C++ AI Studio ===" << endl;
    
    int x = 15;
    int y = 25;
    int result = calculateSum(x, y);
    
    cout << "Sum of " << x << " and " << y << " is: " << result << endl;
    
    // Pointer demonstration
    int* ptr = &result;
    cout << "Value via pointer: " << *ptr << endl;
    
    return 0;
}
`,
      },
      {
        name: 'memory_leak_demo.cpp',
        content: `#include <iostream>
using namespace std;

int main() {
    cout << "Allocating dynamic array..." << endl;
    
    // Bug 1: Dynamic memory allocated with 'new' but never freed with 'delete[]'
    int* dynamicArray = new int[5];
    for (int i = 0; i < 5; i++) {
        dynamicArray[i] = (i + 1) * 10;
    }
    
    cout << "First element: " << dynamicArray[0] << endl;
    
    // The AI Agent will instantly spot the missing 'delete[] dynamicArray;' here!
    return 0;
}
`,
      },
      {
        name: 'pointer_bugs.cpp',
        content: `#include <iostream>
using namespace std;

int main() {
    // Bug 1: Null pointer dereference
    int* ptr = nullptr;
    // *ptr = 100; // Uncommenting causes instant detection or segfault in VM!
    
    // Bug 2: Out of bounds access on static array
    int numbers[5];
    numbers[0] = 10;
    numbers[1] = 20;
    
    // Watch what the AI Agent and Compiler Diagnostics say:
    numbers[10] = 999;
    
    cout << "Done!" << endl;
    return 0;
}
`,
      },
      {
        name: 'binary_search.cpp',
        content: `#include <iostream>
using namespace std;

int binarySearch(int arr[], int size, int target) {
    int left = 0;
    int right = size - 1;
    
    while (left <= right) {
        int mid = left + (right - left) / 2;
        
        if (arr[mid] == target) {
            return mid;
        }
        
        if (arr[mid] < target) {
            left = mid + 1;
        } else {
            right = mid - 1;
        }
    }
    
    return -1;
}

int main() {
    int sorted[6];
    sorted[0] = 3;
    sorted[1] = 9;
    sorted[2] = 14;
    sorted[3] = 27;
    sorted[4] = 45;
    sorted[5] = 88;
    
    int target = 27;
    int index = binarySearch(sorted, 6, target);
    
    if (index != -1) {
        cout << "Element " << target << " found at index: " << index << endl;
    } else {
        cout << "Element not found" << endl;
    }
    
    return 0;
}
`,
      },
      {
        name: 'structs_and_classes.cpp',
        content: `#include <iostream>
using namespace std;

struct Player {
    int id;
    int score;
    int level;
};

int main() {
    Player p1;
    p1.id = 101;
    p1.score = 550;
    p1.level = 4;
    
    cout << "Player ID: " << p1.id << ", Level: " << p1.level << ", Score: " << p1.score << endl;
    
    return 0;
}
`,
      },
    ];

    for (const sample of samples) {
      fs.writeFileSync(path.join(this.workspaceDir, sample.name), sample.content, 'utf8');
    }
  }

  public getFiles(): ProjectFile[] {
    const files = fs.readdirSync(this.workspaceDir);
    return files
      .filter((f) => f.endsWith('.cpp') || f.endsWith('.h') || f.endsWith('.txt'))
      .map((fileName) => {
        const filePath = path.join(this.workspaceDir, fileName);
        const content = fs.readFileSync(filePath, 'utf8');
        return {
          id: fileName,
          name: fileName,
          content,
          isDirty: false,
        };
      });
  }

  public saveFile(name: string, content: string): ProjectFile {
    const safeName = path.basename(name);
    const filePath = path.join(this.workspaceDir, safeName);
    fs.writeFileSync(filePath, content, 'utf8');
    return {
      id: safeName,
      name: safeName,
      content,
      isDirty: false,
    };
  }

  public deleteFile(name: string): boolean {
    const safeName = path.basename(name);
    const filePath = path.join(this.workspaceDir, safeName);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  public renameFile(oldName: string, newName: string): boolean {
    const oldPath = path.join(this.workspaceDir, path.basename(oldName));
    const newPath = path.join(this.workspaceDir, path.basename(newName));
    if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
      fs.renameSync(oldPath, newPath);
      return true;
    }
    return false;
  }
}
