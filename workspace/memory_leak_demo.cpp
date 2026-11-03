#include <iostream>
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
