using System;

// Test the routing decision without opening a browser or contacting a music service.
static class MusicExternalWindowTest {
 static void Check(Uri study,string source,string target,bool gesture,bool allowed){
  if((StudyWindow.MusicExternalLink(study,source,target,gesture)!=null)!=allowed)
   throw new Exception("Unexpected music link routing decision: "+target);
 }
 static void Main(){
  var study=new Uri("http://127.0.0.1:4317/");
  var source=study.AbsoluteUri;
  Check(study,source,"https://music.163.com/song?id=123",true,true);
  Check(study,source,"https://open.spotify.com/track/123",true,true);
  Check(study,source,"https://music.163.com/song?id=123",false,false);
  Check(study,null,"https://music.163.com/song?id=123",true,false);
  Check(study,"https://open.spotify.com/embed/track/123","https://open.spotify.com/track/123",true,false);
  Check(study,"http://127.0.0.1:4318/","https://open.spotify.com/track/123",true,false);
  foreach(var url in new[]{"ms-settings:apps-volume","file:///C:/test.txt","http://music.163.com/","https://music.163.com.example/","https://music.163.com:444/","https://user@open.spotify.com/"})
   Check(study,source,url,true,false);
  Console.WriteLine("PASS: user-initiated music links from the study only; unsafe and unrelated targets rejected");
 }
}
