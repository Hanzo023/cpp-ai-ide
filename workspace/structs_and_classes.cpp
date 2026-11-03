#include <iostream>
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
