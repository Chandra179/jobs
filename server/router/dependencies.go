package router

import (
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

type dependencies struct {
	logger           *zap.Logger
	requestLog       gin.HandlerFunc
	requestBodyLimit gin.HandlerFunc
	readiness        gin.HandlerFunc
	example          gin.HandlerFunc
	jobSearch        gin.HandlerFunc
	jobSources       gin.HandlerFunc
	jobInsights      gin.HandlerFunc
}

type DependenciesConfig struct {
	Logger           *zap.Logger
	RequestLog       gin.HandlerFunc
	RequestBodyLimit gin.HandlerFunc
	Readiness        gin.HandlerFunc
	Example          gin.HandlerFunc
	JobSearch        gin.HandlerFunc
	JobSources       gin.HandlerFunc
	JobInsights      gin.HandlerFunc
}

func NewDependencies(deps *DependenciesConfig) *dependencies {
	return &dependencies{
		logger:           deps.Logger,
		requestLog:       deps.RequestLog,
		requestBodyLimit: deps.RequestBodyLimit,
		readiness:        deps.Readiness,
		example:          deps.Example,
		jobSearch:        deps.JobSearch,
		jobSources:       deps.JobSources,
		jobInsights:      deps.JobInsights,
	}
}
