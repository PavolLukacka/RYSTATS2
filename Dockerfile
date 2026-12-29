FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY SocialStrats/SocialStrats/ .
# ReadyToRun: compiled ahead, so a small sleeping server wakes up sooner.
RUN dotnet publish -c Release -r linux-x64 --no-self-contained -p:PublishReadyToRun=true -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app .
ENV ASPNETCORE_HTTP_PORTS=10000 DOTNET_gcServer=0
EXPOSE 10000
USER $APP_UID
ENTRYPOINT ["dotnet", "SocialStrats.dll"]
