import { GrammarCheckResult, GrammarRoastItem } from '../types';

interface SpellingRule {
  pattern: RegExp;
  fix: string | ((match: string) => string);
  roast: string;
}

// User natural language spelling & grammar rules inside string literals and printed text
const USER_GRAMMAR_SPELLING_RULES: SpellingRule[] = [
  {
    pattern: /\b[Hh]elow\b/g,
    fix: (m) => (m[0] === 'H' ? 'Hello' : 'hello'),
    roast: "Bro waved hello with a missing 'l' and extra confusion 💀",
  },
  {
    pattern: /\b[Ww]ordl\b/g,
    fix: (m) => (m[0] === 'W' ? 'World' : 'world'),
    roast: 'World is spelled backwards, bro is coding in the upside-down 💀',
  },
  {
    pattern: /\b[Ww]rold\b/g,
    fix: (m) => (m[0] === 'W' ? 'World' : 'world'),
    roast: 'Typing fingers scrambled "world" like a morning puzzle 💀',
  },
  {
    pattern: /\b[Ww]elcom\b/g,
    fix: (m) => (m[0] === 'W' ? 'Welcome' : 'welcome'),
    roast: "Welcom without an 'e' at the end is an unfinished welcome 💀",
  },
  {
    pattern: /\b[Ww]ellcome\b/g,
    fix: (m) => (m[0] === 'W' ? 'Welcome' : 'welcome'),
    roast: 'Double "l" in welcome? You are welcoming them too hard 💀',
  },
  {
    pattern: /\b[Cc]alculater\b/g,
    fix: (m) => (m[0] === 'C' ? 'Calculator' : 'calculator'),
    roast: 'Calculater with an "e" is not calculating, dictionary crashed 💀',
  },
  {
    pattern: /\b[Cc]alcualtor\b/g,
    fix: (m) => (m[0] === 'C' ? 'Calculator' : 'calculator'),
    roast: 'Calculator letters got swapped mid-equation 💀',
  },
  {
    pattern: /\b[Pp]rogramm\b/g,
    fix: (m) => (m[0] === 'P' ? 'Program' : 'program'),
    roast: 'German spelling detected in an English string literal 💀',
  },
  {
    pattern: /\b[Pp]rogam\b/g,
    fix: (m) => (m[0] === 'P' ? 'Program' : 'program'),
    roast: 'Dropped the "r" in program, compiler is squinting 💀',
  },
  {
    pattern: /\b[Ss]uccesful(ly)?\b/g,
    fix: (m) => (m.endsWith('ly') ? (m[0] === 'S' ? 'Successfully' : 'successfully') : (m[0] === 'S' ? 'Successful' : 'successful')),
    roast: 'Success without double "c" and double "s" is an error 💀',
  },
  {
    pattern: /\b[Ss]ucessful(ly)?\b/g,
    fix: (m) => (m.endsWith('ly') ? (m[0] === 'S' ? 'Successfully' : 'successfully') : (m[0] === 'S' ? 'Successful' : 'successful')),
    roast: 'Missing a "c" in success, unsuccesful spelling 💀',
  },
  {
    pattern: /\b[Rr]ecieve(d)?\b/g,
    fix: (m) => (m.endsWith('d') ? (m[0] === 'R' ? 'Received' : 'received') : (m[0] === 'R' ? 'Receive' : 'receive')),
    roast: '"I before E except after C" rule was personally victimized 💀',
  },
  {
    pattern: /\b[Dd]efinately\b/g,
    fix: (m) => (m[0] === 'D' ? 'Definitely' : 'definitely'),
    roast: 'Definitely spelled in open defiance of the English language 💀',
  },
  {
    pattern: /\b[Dd]efinetly\b/g,
    fix: (m) => (m[0] === 'D' ? 'Definitely' : 'definitely'),
    roast: 'Vowels vanished into thin air 💀',
  },
  {
    pattern: /\b[Ss]eperate(d)?\b/g,
    fix: (m) => (m.endsWith('d') ? (m[0] === 'S' ? 'Separated' : 'separated') : (m[0] === 'S' ? 'Separate' : 'separate')),
    roast: 'There is "a rat" in separate! Remember the A 💀',
  },
  {
    pattern: /\b[Uu]ntill\b/g,
    fix: (m) => (m[0] === 'U' ? 'Until' : 'until'),
    roast: 'Double "l" in until? Bro gave it an illegal elongation 💀',
  },
  {
    pattern: /\b[Aa]lot\b/g,
    fix: (m) => (m[0] === 'A' ? 'A lot' : 'a lot'),
    roast: '"alot" is not a word, give the spacebar some love 💀',
  },
  {
    pattern: /\b[Nn]ecc?essary\b/g,
    fix: (m) => (m[0] === 'N' ? 'Necessary' : 'necessary'),
    roast: 'One collar, two socks: one "c", two "s" in necessary 💀',
  },
  {
    pattern: /\b[Tt]omm?orow\b/g,
    fix: (m) => (m[0] === 'T' ? 'Tomorrow' : 'tomorrow'),
    roast: 'Tomorrow will come once the spelling gets fixed 💀',
  },
  {
    pattern: /\b[Mm]ispell(ed)?\b/g,
    fix: (m) => (m.endsWith('ed') ? (m[0] === 'M' ? 'Misspelled' : 'misspelled') : (m[0] === 'M' ? 'Misspell' : 'misspell')),
    roast: 'Misspelling the word misspell is the ultimate programmer irony 💀',
  },
  {
    pattern: /\b[Rr]eslut\b/g,
    fix: (m) => (m[0] === 'R' ? 'Result' : 'result'),
    roast: 'Result letters got blended into a spelling hazard 💀',
  },
  {
    pattern: /\b[Rr]esutl\b/g,
    fix: (m) => (m[0] === 'R' ? 'Result' : 'result'),
    roast: 'L and T swapped positions mid-print 💀',
  },
  {
    pattern: /\b[Mm]esage\b/g,
    fix: (m) => (m[0] === 'M' ? 'Message' : 'message'),
    roast: 'Missing an "s" in message, packet dropped 💀',
  },
  {
    pattern: /\b[Ee]rorr?\b/g,
    fix: (m) => (m[0] === 'E' ? 'Error' : 'error'),
    roast: 'Making an error while typing the word error is inception 💀',
  },
  {
    pattern: /\b[Nn]umbr\b/g,
    fix: (m) => (m[0] === 'N' ? 'Number' : 'number'),
    roast: 'Number without an "e", bro was on a vowel diet 💀',
  },
  {
    pattern: /\b[Aa]nwser\b/g,
    fix: (m) => (m[0] === 'A' ? 'Answer' : 'answer'),
    roast: 'Wrong answer to how answer is spelled 💀',
  },
  {
    pattern: /\b[Qq]ueston\b/g,
    fix: (m) => (m[0] === 'Q' ? 'Question' : 'question'),
    roast: 'Question is missing the "i", question everything 💀',
  },
  {
    pattern: /\b[Tt]emprature\b/g,
    fix: (m) => (m[0] === 'T' ? 'Temperature' : 'temperature'),
    roast: 'Temperature dropped the middle "e" 💀',
  },
  {
    pattern: /\b[Ee]ntr\b/g,
    fix: (m) => (m[0] === 'E' ? 'Enter' : 'enter'),
    roast: 'Enter got cut off before it could enter 💀',
  },
  {
    pattern: /\b[Pp]ls\b/g,
    fix: (m) => (m[0] === 'P' ? 'Please' : 'please'),
    roast: 'Begging the user with "pls" in production output 💀',
  },
  {
    pattern: /\b[Pp]lz\b/g,
    fix: (m) => (m[0] === 'P' ? 'Please' : 'please'),
    roast: '"plz" looks like a 2008 MSN chat status 💀',
  },
  {
    pattern: /\b[Tt]e?hx\b/g,
    fix: (m) => (m[0] === 'T' ? 'Thanks' : 'thanks'),
    roast: 'Text message abbreviation in console text 💀',
  },
  {
    pattern: /\b[Tt]eh\b/g,
    fix: (m) => (m[0] === 'T' ? 'The' : 'the'),
    roast: '"teh" is the oldest keyboard typo in human history 💀',
  },
  {
    pattern: /\b[Tt]aht\b/g,
    fix: (m) => (m[0] === 'T' ? 'That' : 'that'),
    roast: 'A and H swapped places 💀',
  },
  {
    pattern: /\b[Ww]aht\b/g,
    fix: (m) => (m[0] === 'W' ? 'What' : 'what'),
    roast: 'Waht? Even the compiler is asking what 💀',
  },
  {
    pattern: /\b[Dd]ont\b/g,
    fix: (m) => (m[0] === 'D' ? "Don't" : "don't"),
    roast: 'Missing apostrophe in "don\'t" 💀',
  },
  {
    pattern: /\b[Cc]ant\b/g,
    fix: (m) => (m[0] === 'C' ? "Can't" : "can't"),
    roast: 'Missing apostrophe turns can\'t into cant 💀',
  },
  {
    pattern: /\b[Ww]ont\b/g,
    fix: (m) => (m[0] === 'W' ? "Won't" : "won't"),
    roast: 'Missing apostrophe in "won\'t" 💀',
  },
  {
    pattern: /\b[Bb]egining\b/g,
    fix: (m) => (m[0] === 'B' ? 'Beginning' : 'beginning'),
    roast: 'Beginning needs two "n"s to truly begin 💀',
  },
  {
    pattern: /\b[Oo]cc?ured\b/g,
    fix: (m) => (m[0] === 'O' ? 'Occurred' : 'occurred'),
    roast: 'Double "c" and double "r" in occurred 💀',
  },
];

// Keyword typos dictionary
const KEYWORD_TYPOS: { pattern: RegExp; correct: string | ((lang: string) => string); roast: string; cat: any }[] = [
  { pattern: /\bfuntion\b/gi, correct: (lang) => (lang === 'python' ? 'def' : 'function'), roast: 'Bro was having too much "fun" typing function 💀', cat: 'typo_keyword' },
  { pattern: /\bfunciton\b/gi, correct: (lang) => (lang === 'python' ? 'def' : 'function'), roast: 'Typing fingers moving faster than your brain 💀', cat: 'typo_keyword' },
  { pattern: /\bretrun\b/gi, correct: 'return', roast: 'Bro tried to re-turn around backwards 💀', cat: 'typo_keyword' },
  { pattern: /\bretun\b/gi, correct: 'return', roast: 'Where did the "r" go? Swallowed by the compiler 💀', cat: 'typo_keyword' },
  { pattern: /\bprnit\b/gi, correct: (lang) => (lang === 'pseudocode' ? 'DISPLAY' : 'print'), roast: 'Prnit? Printer ran out of ink mid-word 💀', cat: 'typo_keyword' },
  { pattern: /\bpritn\b/gi, correct: (lang) => (lang === 'pseudocode' ? 'DISPLAY' : 'print'), roast: 'Keyboard keys scrambled like morning eggs 💀', cat: 'typo_keyword' },
  { pattern: /\bAcceptt\b/gi, correct: 'ACCEPT', roast: 'Double T because you really want that input accepted 💀', cat: 'typo_keyword' },
  { pattern: /\bdispaly\b/gi, correct: 'DISPLAY', roast: 'Dispaly is wild, spelling in 480p 💀', cat: 'typo_keyword' },
  { pattern: /\bdislpay\b/gi, correct: 'DISPLAY', roast: 'L and S got twisted in DISPLAY 💀', cat: 'typo_keyword' },
  { pattern: /\bwhlie\b/gi, correct: 'while', roast: 'Whlie loop gonna spin into another dimension 💀', cat: 'typo_keyword' },
  { pattern: /\blenght\b/gi, correct: 'length', roast: 'Lenght is a classic spelling bee trauma 💀', cat: 'typo_keyword' },
  { pattern: /\bstirng\b/gi, correct: 'string', roast: 'Stirng? Bro made a noodle typo 💀', cat: 'typo_keyword' },
  { pattern: /\bintegre\b/gi, correct: 'integer', roast: 'Integre sounds like French mathematics 💀', cat: 'typo_keyword' },
  { pattern: /\bbooe?lan\b/gi, correct: 'boolean', roast: 'Spooky boooo-lean typo 💀', cat: 'typo_keyword' },
];

// Cursed variable patterns
const CURSED_VARS: { pattern: RegExp; suggested: string; roast: string }[] = [
  { pattern: /\b(thingy\d*|thing\d*)\b/g, suggested: 'itemData', roast: '"thingy" is not a data structure bro 💀' },
  { pattern: /\b(temp\d{2,}|tmp\d{2,})\b/g, suggested: 'tempBuffer', roast: 'Random numbers at the end of temp variables gives pure panic energy 💀' },
  { pattern: /\b(asdf\d*|qwer\d*|zxcv\d*)\b/g, suggested: 'inputBuffer', roast: 'Home row key smash detected, bro surrendered to the keyboard 💀' },
  { pattern: /\b(persoudo\d*)\b/g, suggested: 'pseudoVar', roast: 'Persoudo is phonetic chaos 💀' },
  { pattern: /\b(bruh\d*|idk\d*|omg\d*)\b/g, suggested: 'statusFlag', roast: 'Naming variables after emotional breakdowns 💀' },
];

/**
 * Fast offline heuristic grammar, spelling & cursed naming inspector (0ms)
 * Diagnoses BOTH code syntax and user natural language grammar in string literals.
 */
export function runHeuristicGrammarCheck(
  code: string,
  fileName: string = 'main.cpp',
  activeLanguage: string = 'cpp',
  userMessage: string = ''
): GrammarCheckResult {
  const langLower = (activeLanguage || 'cpp').toLowerCase();
  const lines = (code || '').split('\n');
  const items: GrammarRoastItem[] = [];
  let fixedCode = code;

  // 1. Keyword typos scans
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const kt of KEYWORD_TYPOS) {
      if (kt.pattern.test(line)) {
        const replacement = typeof kt.correct === 'function' ? kt.correct(langLower) : kt.correct;
        items.push({
          whatYouWrote: line.match(kt.pattern)?.[0] || 'typo',
          whatYouMeant: replacement,
          roast: kt.roast,
          category: kt.cat,
          line: i + 1,
        });
        fixedCode = fixedCode.replace(kt.pattern, replacement);
      }
    }
  }

  // 2. User Natural Language Grammar & Spelling inside String Literals
  // (e.g. DISPLAY "Helow!", cout << "Welcom to calculater", print("Helow wordl!"))
  const stringLiteralRegex = /(["'])(.*?)\1/g;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let match: RegExpExecArray | null;
    while ((match = stringLiteralRegex.exec(line)) !== null) {
      const quote = match[1];
      const stringContent = match[2];
      if (!stringContent || stringContent.length < 2) continue;

      let updatedStringContent = stringContent;

      for (const rule of USER_GRAMMAR_SPELLING_RULES) {
        let ruleMatch: RegExpExecArray | null;
        const ruleRegex = new RegExp(rule.pattern.source, rule.pattern.flags);
        while ((ruleMatch = ruleRegex.exec(stringContent)) !== null) {
          const badWord = ruleMatch[0];
          const correctedWord = typeof rule.fix === 'function' ? rule.fix(badWord) : rule.fix;

          if (badWord !== correctedWord) {
            items.push({
              whatYouWrote: badWord,
              whatYouMeant: correctedWord,
              roast: rule.roast,
              category: 'user_grammar',
              line: i + 1,
            });

            updatedStringContent = updatedStringContent.replace(
              new RegExp(`\\b${badWord}\\b`, 'g'),
              correctedWord
            );
          }
        }
      }

      if (updatedStringContent !== stringContent) {
        const originalQuoted = `${quote}${stringContent}${quote}`;
        const correctedQuoted = `${quote}${updatedStringContent}${quote}`;
        fixedCode = fixedCode.replace(originalQuoted, correctedQuoted);
      }
    }
  }

  // 3. Polyglot confusion checks
  if (langLower === 'python' && /std::|cout\s*<</.test(code)) {
    items.push({
      whatYouWrote: 'cout << / std::',
      whatYouMeant: 'print(...)',
      roast: 'Bro forgot this is a Python file and started screaming C++ streams 💀',
      category: 'polyglot_confusion',
      line: 1,
    });
    fixedCode = fixedCode.replace(/std::cout\s*<<\s*([^;]+);/g, 'print($1)');
  }
  if ((langLower === 'cpp' || langLower === 'c') && /^\s*def\s+\w+/m.test(code)) {
    items.push({
      whatYouWrote: 'def function():',
      whatYouMeant: 'void function() { ... }',
      roast: "Bro snuck Python syntax into a C++ translation unit like we wouldn't notice 💀",
      category: 'polyglot_confusion',
      line: 1,
    });
  }

  // 4. Cursed variable names
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const cv of CURSED_VARS) {
      const cvMatch = line.match(cv.pattern);
      if (cvMatch) {
        items.push({
          whatYouWrote: cvMatch[0],
          whatYouMeant: cv.suggested,
          roast: cv.roast,
          category: 'cursed_variable',
          line: i + 1,
        });
        fixedCode = fixedCode.replace(new RegExp(`\\b${cvMatch[0]}\\b`, 'g'), cv.suggested);
      }
    }
  }

  // 5. Chaotic comments
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/(\/\/|#)\s*(idk|pls work|pray|why|who wrote|help me|bruh|omg|cursed)/i.test(line)) {
      items.push({
        whatYouWrote: line.trim(),
        whatYouMeant: '// Documented implementation detail',
        roast: 'This comment belongs in a museum of coder suffering 💀',
        category: 'chaotic_comment',
        line: i + 1,
      });
      fixedCode = fixedCode.replace(line, `${line.startsWith('#') ? '#' : '//'} Validated logic block`);
    }
  }

  // 6. User prompt typos / broken phrasing
  if (userMessage && userMessage.trim().length > 0) {
    if (/why it not work|how make code|dun know|plz fix|bro help/i.test(userMessage)) {
      items.push({
        whatYouWrote: userMessage.slice(0, 40),
        whatYouMeant: 'Please diagnose the execution failure and explain the fix.',
        roast: 'Prompt sounds like communicating via cave drawings 💀',
        category: 'broken_english',
        line: 1,
      });
    }
  }

  // Calculate Skull Damage Score (1 to 5)
  let score: 1 | 2 | 3 | 4 | 5 = 1;
  let title = 'Code is Clean 💀';
  let overallRoast = 'No cursed variables, grammar crimes, or string typos spotted. Your English teacher and compiler are nodding in approval 💀';

  if (items.length === 0) {
    score = 1;
  } else if (items.length <= 2 && items.every((i) => i.category === 'user_grammar' || i.category === 'typo_keyword')) {
    score = 2;
    title = 'Dictionary in Shambles 💀';
    overallRoast = 'Syntax might be running, but the English dictionary is in tears over those string typos 💀';
  } else if (items.length <= 4) {
    score = 3;
    title = 'Keyboard Catastrophe 💀';
    overallRoast = 'Cursed variable names and spelling bee trauma caught in 4K 💀';
  } else if (items.length <= 6) {
    score = 4;
    title = 'Terminal Brain Rot 💀';
    overallRoast = 'Mixing languages, cursed typos, and chaotic strings. Your keyboard needs an exorcism 💀';
  } else {
    score = 5;
    title = 'Bro Invented a New Language 💀';
    overallRoast = 'Alien grammar detected. Even the compiler has packed its bags and left the building 💀';
  }

  return {
    skullDamageScore: score,
    skullDamageTitle: title,
    overallRoast,
    items,
    translatedIntent: items.length > 0
      ? `Standardized ${items.length} grammar & spelling mistake(s) across code logic and string literals.`
      : 'Source code logic and grammar are verified clean.',
    fixedCode,
    language: langLower,
  };
}
