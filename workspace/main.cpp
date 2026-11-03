#include <iostream>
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
