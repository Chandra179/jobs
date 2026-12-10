package jobs

import (
	"errors"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/Chandra179/jobs/server/internal/aggregator"
)

var experienceQuery = regexp.MustCompile(`(?i)(?:^|[\s,])(?:(with|requiring|requires|having)\s+)?(?:(at\s+least|minimum(?:\s+of)?)\s+)?([0-9]+(?:\.[0-9]{1,2})?)\s*(\+)?\s*(years?|yrs?|y|months?|mos?|exp(?:erience)?)\.?(?:\s*(\+))?(?:\s+(?:of\s+)?(?:(?:work|professional)\s+)?experience)?\s*$`)

func (request *searchRequest) parseExperienceQuery() error {
	if match := experienceQuery.FindStringSubmatch(request.Query); match != nil {
		verb, minimum, number, leadingPlus, unit, trailingPlus := match[1], match[2], match[3], match[4], match[5], match[6]
		value, err := strconv.ParseFloat(number, 64)
		if !strings.HasPrefix(strings.ToLower(unit), "m") {
			value *= 12
		}
		if err != nil || value > aggregator.MaxExperienceMonths {
			return errors.New("search experience must be between 0 and 1200 months")
		}

		if strings.EqualFold(verb, "requiring") || strings.EqualFold(verb, "requires") || minimum != "" || leadingPlus != "" || trailingPlus != "" {
			if request.RequiredMonths == nil {
				months := int(math.Ceil(value))
				request.RequiredMonths = &months
			}
		} else if request.CandidateMonths == nil {
			months := int(math.Floor(value))
			request.CandidateMonths = &months
		}
		request.Query = strings.TrimSpace(strings.TrimSuffix(request.Query, match[0]))
	}

	if request.RequiredMonths != nil && request.CandidateMonths != nil && *request.RequiredMonths > *request.CandidateMonths {
		return errors.New("min_required_experience_months must be at most candidate_experience_months when both are supplied")
	}
	return nil
}

func (filter experienceFilter) matches(experience *aggregator.Experience) bool {
	if filter.CandidateMonths == nil && filter.RequiredMonths == nil {
		return true
	}
	if experience == nil || experience.MinimumRequiredMonths == nil {
		return false
	}
	minimum := *experience.MinimumRequiredMonths
	return (filter.CandidateMonths == nil || minimum <= *filter.CandidateMonths) &&
		(filter.RequiredMonths == nil || minimum >= *filter.RequiredMonths)
}
