#include <iostream>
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
