package processor

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

type themePattern struct {
	pattern *regexp.Regexp
	key     string
}

var responsibilityThemes = []themePattern{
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

func themeQuotes(clauses []string, themes []themePattern) map[string]string {
	var quotes map[string]string
	for _, clause := range clauses {
		for _, theme := range themes {
			if _, matched := quotes[theme.key]; matched {
				continue
			}
			if span := theme.pattern.FindStringIndex(clause); span != nil {
				if quotes == nil {
					quotes = make(map[string]string)
				}
				quotes[theme.key] = excerpt(clause, span[0])
			}
		}
	}
	return quotes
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
