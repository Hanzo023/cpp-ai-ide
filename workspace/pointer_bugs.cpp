#include <iostream>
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
