package processor

import (
	"iter"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// The first capture identifies responsibility headings. The others end a section.
var sectionHeading = regexp.MustCompile(`(?i)\b((?:(?:key|core|your|main|essential) )?responsibilities|what you(?:['’]ll| will) do|` +
	`(?:deine|ihre) aufgaben|das erwartet dich)|\b(?:(?:(?:minimum|basic|required|preferred|desired) )?(?:qualifications|requirements)|` +
	`what (?:we require|we value|we(?:['’]re| are) looking for|we look for|you bring)|who you are|technologies|` +
	`benefits|compensation|salary|what we offer|how to apply|interview process|about (?:you|us|the company)|(?:dein|ihr) profil)\b`)

var clauseSeparator = regexp.MustCompile(`[\r\n•]+|[.!?;][ \t]+`)
var roleAction = regexp.MustCompile(`(?i)^(?:in this role,?\s+)?(?:you(?:['’]ll| will)|du|sie werden)\s+(?:help\s+)?(?:design|build|develop|implement|maintain|operate|deploy|test|debug|lead|mentor|collaborate|partner|work|improve|entwirfst|entwickelst|betreibst|gestaltest|arbeitest)\b`)
var qualification = regexp.MustCompile(`(?i)^(?:(?:you (?:must|have|need|should)|(?:strong |solid |proven |prior )?experience|knowledge|familiarity|proficiency|bachelor|minimum)\b|\d+\+?\s+years?\b)`)

var responsibilityThemes = []struct {
	pattern *regexp.Regexp
	key     string
}{
	{
		regexp.MustCompile(`(?i)\b(?:design\w*|build\w*|develop\w*|maintain\w*|operat(?:e|es|ed|ing)|implement\w*|(?:weiter)?entwickl\w*|konzeption|bereitstell\w*)\b.{0,120}\b(?:apis?|services?|micro[- ]?services?|applications?|backend systems?|anwendungen|softwarelösungen)\b`),
		"build-and-operate-services",
	},
	{
		regexp.MustCompile(`(?i)\b(?:identif\w*|improv\w*|maintain\w*|ensur\w*|design\w*|resolv\w*|test\w*|debug\w*|sicherstell\w*|optim\w*|automat\w*|fehleranalyse)\b.{0,130}\b(?:reliability|quality|test\w*|incidents?|operational excellence|resilien\w*|fault tolerance|systemstabilität|stabilität|qualität\w*)\b`),
		"improve-reliability",
	},
	{
		regexp.MustCompile(`(?i)\b(?:collaborat\w*|work\w*|partner\w*|zusammenarbeit|arbeite\w*)\b.{0,85}\b(?:designers?|product (?:managers?|teams?|management|partners?)|stakeholders?|cross[- ]functional|interdisciplinary|interdisziplinär\w*|fachabteilungen|produktmanagement)\b`),
		"collaborate-across-teams",
	},
	{
		regexp.MustCompile(`(?i)\b(?:mentor\w*|coach\w*|guide\w*|anleit\w*)\b.{0,60}\b(?:engineers?|teammates?|team members?|colleagues?|entwickler\w*|kolleg\w*)\b`),
		"mentor-and-lead-engineers",
	},
}

func responsibilityCandidates(text string) iter.Seq[string] {
	return func(yield func(string) bool) {
		headings := findHeadings(text)
		foundSection := false
		for i, heading := range headings {
			if heading[2] < 0 {
				continue
			}
			foundSection = true
			end := len(text)
			if i+1 < len(headings) {
				end = headings[i+1][0]
			}
			for _, part := range clauseSeparator.Split(text[heading[1]:end], -1) {
				clause := cleanClause(part)
				if clause != "" && !qualification.MatchString(clause) && !yield(clause) {
					return
				}
			}
		}
		if !foundSection {
			for _, part := range clauseSeparator.Split(text, -1) {
				if clause := cleanClause(part); roleAction.MatchString(clause) && !yield(clause) {
					return
				}
			}
		}
	}
}

func findHeadings(text string) [][]int {
	matches := sectionHeading.FindAllStringSubmatchIndex(text, -1)
	headings := matches[:0]
	for _, match := range matches {
		before := text[strings.LastIndexByte(text[:match[0]], '\n')+1 : match[0]]
		after := strings.TrimLeft(text[match[1]:], " \t")
		first, _ := utf8.DecodeRuneInString(text[match[0]:])
		following, _ := utf8.DecodeRuneInString(after)
		// Accept standalone headings and colon labels. Flattened feeds also use
		// capitalized headings followed by a new capitalized phrase.
		if strings.Trim(before, " \t\r#*-") == "" || strings.HasPrefix(after, ":") ||
			(unicode.IsUpper(first) && (unicode.IsUpper(following) || unicode.IsDigit(following))) {
			headings = append(headings, match)
		}
	}
	return headings
}

func cleanClause(text string) string {
	return strings.Trim(strings.Join(strings.Fields(text), " "), ": -–—•#*")
}

func excerpt(clause string, matchStart int) string {
	const maxRunes = 280
	if utf8.RuneCountInString(clause) <= maxRunes {
		return clause
	}
	// A long flattened bullet list may contain a match well past its start.
	runes := []rune(clause[matchStart:])
	return strings.TrimSpace(string(runes[:min(maxRunes, len(runes))]))
}
