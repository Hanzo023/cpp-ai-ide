import { describe, it, expect } from 'vitest';
import { MultiFilePreprocessor } from '../server/compiler/multi_file_preprocessor';

describe('Multi-File Compilation & Header Linking', () => {
  it('inlines workspace headers into the entry file', () => {
    const mainCode = `#include "student.h"
#include <iostream>

int main() {
    Student s("Bob");
    s.sayHi();
    return 0;
}
`;
    const headerCode = `#pragma once
#include <string>

class Student {
public:
    std::string name;
    Student(std::string n) : name(n) {}
    void sayHi() { std::cout << "Hi " << name << std::endl; }
};
`;
    const files = [
      { name: 'student.h', content: headerCode },
      { name: 'main.cpp', content: mainCode },
    ];

    const preprocessed = MultiFilePreprocessor.preprocess(mainCode, files, 'main.cpp');
    expect(preprocessed).toContain('class Student');
    expect(preprocessed).toContain('std::string name');
    expect(preprocessed).not.toContain('#pragma once');
  });

  it('links companion implementation files', () => {
    const mainCode = `int main() { return helper(); }`;
    const companionCode = `int helper() { return 42; }`;
    const files = [
      { name: 'main.cpp', content: mainCode },
      { name: 'utils.cpp', content: companionCode },
    ];

    const preprocessed = MultiFilePreprocessor.preprocess(mainCode, files, 'main.cpp');
    expect(preprocessed).toContain('int helper()');
    expect(preprocessed).toContain('return helper()');
  });
});
