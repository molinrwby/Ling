using System;
using System.Threading.Tasks;

static class WebViewSaveReceiptTest {
 static void Main(){
  int calls=0;
  var saved=StudyWindow.ReadEditorReceipt(script=>Task.FromResult(++calls==1?"\"pending\"":calls==2?"null":"true"),2000).GetAwaiter().GetResult();
  if(saved!="true" || calls!=3)throw new Exception("Expected successful polled receipt");
  var failed=StudyWindow.ReadEditorReceipt(script=>Task.FromResult("false"),2000).GetAwaiter().GetResult();
  if(failed!="false")throw new Exception("Expected failed receipt");
  ExpectTimeout(script=>new TaskCompletionSource<string>().Task);
  calls=0;
  ExpectTimeout(script=>++calls==1?Task.FromResult("\"pending\""):new TaskCompletionSource<string>().Task);
  if(calls!=2)throw new Exception("The timeout case must reach polling");
  Console.WriteLine("PASS: WebView2 save receipt success, rejection, initial hang and polling hang");
 }
 static void ExpectTimeout(Func<string,Task<string>> execute){
  try{StudyWindow.ReadEditorReceipt(execute,500).GetAwaiter().GetResult();}
  catch(TimeoutException){return;}
  throw new Exception("Expected a bounded renderer wait");
 }
}
